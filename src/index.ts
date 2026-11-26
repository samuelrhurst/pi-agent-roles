import { join } from "node:path";
import { readFileSync } from "node:fs";
import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { planToolName } from "./builtins.ts";
import { registerChild, runSubagent, createAdapterNames, type AdapterNames } from "./delegate.ts";
import { registerPlanTool } from "./plans.ts";
import { allowedSubagents, loadProfiles, splitModel, type Profile, type ThinkingLevel } from "./profiles.ts";

const stateKey = "pi-agent-profiles";
const toolName = "delegate_agent";
const configFile = "agents";
const isGenericDelegation = (name: string) => name === "subagent";

type Baseline = { model?: string; thinkingLevel: ThinkingLevel; tools: string[] };
type Selection = { name: string; baseline: Baseline };

export default function agentProfiles(pi: ExtensionAPI, child?: { name: string; profiles: [string, Profile][]; adapters: AdapterNames }) {
  let profiles = new Map<string, Profile>();
  let active: string | undefined;
  let adapters: AdapterNames = child?.adapters ?? {};
  let baseline: Baseline;
  let switching = false;
  let startupError: string | undefined;
  let dialogOpen = false;
  let unbindKeys: (() => void) | undefined;
  const registrations = new Map<string, NonNullable<ReturnType<typeof registerChild>>>();

  const profile = () => active ? profiles.get(active) : undefined;
  const mainNames = () => [...profiles].filter(([, profile]) => !mainUnavailable(profile)).map(([name]) => name);

  function mainUnavailable(profile: Profile | undefined): string | undefined {
    if (profile?.enabled === false) return "Agent profile is disabled";
    if (profile?.canBeMainAgent === false) return "Agent profile is subagent-only";
  }
  const children = () => allowedSubagents(profiles, active).filter(name => registrations.has(name));

  function clearChildren() {
    for (const registration of registrations.values()) registration.dispose();
    registrations.clear();
  }

  const childContext = !!child;
  function startupDefault(): string | undefined {
    const candidate = profiles.get("default");
    if (!childContext && candidate && !mainUnavailable(candidate)) return "default";
  }

  function registerChildren(ctx: ExtensionContext) {
    clearChildren();
    const errors = new Set<string>();
    for (const [name, child] of profiles) {
      if (child.enabled === false || child.canBeSubagent === false) continue;
      try {
        const registration = registerChild(pi, name, child, profiles, adapters, !childContext);
        if (registration) registrations.set(name, registration);
      } catch (error) {
        errors.add((error as Error).message);
      }
    }
    for (const error of errors) warn(ctx, error);
  }
  const updateStatus = (ctx: ExtensionContext) => ctx.ui.setStatus(stateKey, active ? `agent: ${active}` : undefined);

  function warn(ctx: ExtensionContext, message: string) {
    if (ctx.hasUI) ctx.ui.notify(message, "warning");
    else console.error(`[agent-profiles] ${message}`);
  }

  function snapshot(ctx: ExtensionContext): Baseline {
    return {
      model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
      thinkingLevel: pi.getThinkingLevel(),
      tools: pi.getActiveTools().filter((name) => name !== toolName),
    };
  }

  function selectTools() {
    const tools = (profile()?.tools ?? baseline.tools).filter((name) => name !== toolName && (!active || !isGenericDelegation(name)));
    if (active === "default" && !profile()?.tools) {
      for (const name of ["web_search", "fetch_content", "get_search_content", "source_check"]) if (!tools.includes(name)) tools.push(name);
    }
    if (children().length) {
      tools.push(child ? "subagent" : toolName);
    }
    pi.setActiveTools(tools);
  }

  async function apply(name: string, ctx: ExtensionContext, persist: boolean) {
    const next = profiles.get(name);
    if (!next && name !== "off") throw new Error(`Unknown agent profile: ${name}`);
    const unavailable = child ? (next?.canBeSubagent === false ? "Agent cannot be a subagent" : undefined) : mainUnavailable(next);
    if (unavailable) throw new Error(`${unavailable}: ${name}`);
    const target = next?.model ?? baseline.model;
    if (target) {
      const [provider, id] = splitModel(target);
      const model = ctx.modelRegistry.find(provider, id);
      if (!model) throw new Error(`Model not found: ${target}`);
      if (!ctx.modelRegistry.hasConfiguredAuth(model)) throw new Error(`No credentials configured for ${target}`);
      if (ctx.model?.provider !== provider || ctx.model?.id !== id) {
        if (!await pi.setModel(model)) throw new Error(`Could not select ${target}`);
      }
    }
    pi.setThinkingLevel(next?.thinkingLevel ?? baseline.thinkingLevel);
    active = next ? name : undefined;
    registerChildren(ctx);
    selectTools();
    updateStatus(ctx);
    if (persist) pi.appendEntry(stateKey, { name, baseline } satisfies Selection);
  }

  function savedSelection(ctx: ExtensionContext): Selection | undefined {
    const entry = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === stateKey);
    const saved = entry?.type === "custom" ? entry.data as Partial<Selection> | undefined : undefined;
    if (typeof saved?.name === "string" && Array.isArray(saved.baseline?.tools)) {
      return { name: saved.name, baseline: saved.baseline };
    }
  }

  async function choose(ctx: ExtensionContext, chooseName: () => Promise<string | undefined> | string | undefined) {
    if (switching) return;
    if (!ctx.isIdle()) return warn(ctx, "Wait for the current run to finish before switching agents.");
    switching = true;
    try {
      const name = await chooseName();
      if (!name) return;
      if (!ctx.isIdle()) return warn(ctx, "Wait for the current run to finish before switching agents.");
      if (!active) {
        if (name === "off" && !startupError) return;
        baseline = snapshot(ctx);
      }
      await apply(name, ctx, true);
      startupError = undefined;
    } catch (error) {
      warn(ctx, (error as Error).message);
    } finally {
      switching = false;
    }
  }

  async function pick(ctx: ExtensionContext) {
    const available = mainNames();
    if (!available.length) return warn(ctx, `No profiles available for the main session in ${configFile}.`);
    if (!ctx.hasUI) return warn(ctx, "Use /agent <name> to select a profile without the picker.");
    await choose(ctx, async () => {
      const names = ["off", ...available];
      const labels = names.map((name) => `${name}${name === (active ?? "off") ? " (active)" : ""}`);
      const choice = await ctx.ui.select("Select agent profile", labels);
      return choice === undefined ? undefined : names[labels.indexOf(choice)];
    });
  }

  function cycle(ctx: ExtensionContext) {
    const names = mainNames();
    return choose(ctx, () => names[(names.indexOf(active ?? "") + 1) % names.length]);
  }

  pi.registerFlag("agent-profile", { type: "string", description: "Start with a named agent profile" });
  pi.registerShortcut("ctrl+.", { description: "Pick an agent profile", handler: pick });
  pi.registerCommand("agent", {
    description: "Switch agent profiles: /agent [name|off]",
    getArgumentCompletions(prefix) {
      return ["off", ...mainNames()].filter((name) => name.startsWith(prefix)).map((name) => ({
        value: name,
        label: name,
        description: profiles.get(name)?.description,
      }));
    },
    async handler(args, ctx) {
      const name = args.trim();
      if (name) await choose(ctx, () => name);
      else await pick(ctx);
    },
  });

  pi.on("session_start", async (event, ctx) => {
    const paths = [join(getAgentDir(), configFile)];
    if (ctx.isProjectTrusted()) paths.push(join(ctx.cwd, CONFIG_DIR_NAME, configFile));
    const loaded = child ? { profiles: new Map(child.profiles), errors: [] } : loadProfiles(paths);
    profiles = loaded.profiles;
    if (!child) adapters = createAdapterNames(profiles);
    for (const error of loaded.errors) warn(ctx, error);

    const saved = savedSelection(ctx);
    baseline = saved?.baseline ?? snapshot(ctx);
    const flag = pi.getFlag("agent-profile");
    const fromFlag = typeof flag === "string" && event.reason === "startup";
    const name = child?.name ?? (fromFlag ? flag : saved?.name ?? startupDefault());
    if (name !== undefined) {
      try {
        await apply(name, ctx, fromFlag || !saved);
      } catch (error) {
        const message = `Could not activate ${name}: ${(error as Error).message}`;
        if (fromFlag) startupError = message;
        warn(ctx, message);
        if (!fromFlag && saved && mainUnavailable(profiles.get(name))) {
          // Pi may have restored this profile's model or tools from the transcript.
          await clearUnavailableSelection(ctx, true);
        } else {
          selectTools();
        }
      }
    }
    updateStatus(ctx);
    if (ctx.mode === "tui") {
      // Shift+Tab is reserved by Pi's shortcut API. Intercept it only when there are
      // profiles to cycle, and leave it alone while an extension dialog owns input.
      unbindKeys = ctx.ui.onTerminalInput((data) => {
        if (dialogOpen || !matchesKey(data, "shift+tab") || !mainNames().length) return;
        if (!switching) void cycle(ctx);
        return { consume: true };
      });
    }
  });
  pi.on("ui_prompt_start", () => { dialogOpen = true; });
  pi.on("ui_prompt_end", () => { dialogOpen = false; });
  pi.on("session_shutdown", () => {
    unbindKeys?.();
    clearChildren();
  });

  async function clearUnavailableSelection(ctx: ExtensionContext, persist: boolean) {
    try {
      await apply("off", ctx, persist);
    } catch (error) {
      active = undefined;
      clearChildren();
      selectTools();
      updateStatus(ctx);
      warn(ctx, `Could not restore the settings before the unavailable profile: ${(error as Error).message}`);
    }
  }

  pi.on("session_tree", async (_event, ctx) => {
    const saved = savedSelection(ctx);
    baseline = saved?.baseline ?? baseline;
    const unavailable = saved && mainUnavailable(profiles.get(saved.name));
    if (unavailable) {
      warn(ctx, `${unavailable}: ${saved?.name}`);
      await clearUnavailableSelection(ctx, false);
      return;
    }
    try {
      await apply(saved?.name ?? startupDefault() ?? "off", ctx, false);
    } catch (error) {
      active = undefined;
      clearChildren();
      selectTools();
      updateStatus(ctx);
      warn(ctx, (error as Error).message);
    }
  });

  pi.on("input", (event, ctx) => {
    const current = profile();
    const skills = current ? [...(current.skills ?? []), ...(current.bundledSkills ?? []).map(skill => skill.name)] : undefined;
    const skillName = /^\/skill:([^\s]+)/.exec(event.text.trimStart())?.[1];
    const reason = startupError ?? (switching ? "Agent profile is switching. Try again shortly." : undefined)
      ?? (skillName && skills && !skills.includes(skillName) ? `Skill ${skillName} is not enabled for ${active}.` : undefined);
    if (reason) {
      warn(ctx, reason);
      return { action: "handled" };
    }
    const bundled = current?.bundledSkills?.find(skill => skill.name === skillName);
    if (bundled) {
      const body = readFileSync(bundled.filePath, "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
      const args = event.text.trimStart().slice(`/skill:${skillName}`.length).trim();
      return { action: "transform", text: `<skill name="${bundled.name}" location="${bundled.filePath}">\nBase directory: ${bundled.baseDir}\n${body}\n</skill>\n${args}` };
    }
  });

  pi.on("before_agent_start", (event) => {
    const current = profile();
    if (!current) return;
    const options = event.systemPromptOptions;
    if (current.systemPrompt) options.customPrompt = current.systemPrompt;
    const bundled = current.bundledSkills ?? [];
    options.skills = [...options.skills.filter(skill => (current.skills ?? []).includes(skill.name) && !bundled.some(local => local.name === skill.name)), ...bundled];
    const allowed = children();
    if (current) {
      // Resolve at each run too: tools such as MCP tools may register after session_start.
      selectTools();
      options.selectedTools = pi.getActiveTools();
    }
    if (allowed.length) {
      options.sections.agent_delegation = `Agents available via ${child ? "subagent" : toolName}: ${allowed.join(", ")}.`;
    }
  });

  pi.on("tool_call", (event) => {
    if (active && isGenericDelegation(event.toolName)) {
      const input = event.input as Record<string, unknown>;
      if (!child || Object.keys(input).some(key => !["agent", "task", "async", "context"].includes(key)) || typeof input.agent !== "string" || !children().includes(input.agent) || typeof input.task !== "string" || input.async === true || (input.context !== undefined && input.context !== "fresh")) {
        return { block: true, reason: "Delegation must target an allowed configured agent with a task in a fresh foreground session." };
      }
      // Only translate after checking the public ID against this parent's policy.
      // The model never controls adapter names, definitions, or discovery paths.
      input.agent = adapters[input.agent as string];
      input.async = false;
      input.context = "fresh";
      return;
    }
    const tools = profile()?.tools;
    if (event.toolName !== toolName && tools && !tools.includes(event.toolName)) {
      return { block: true, reason: `${event.toolName} is not enabled for ${active}.` };
    }
  });

  registerPlanTool(pi, () => active === "plan" && profile()?.tools?.includes(planToolName) === true);

  pi.registerTool({
    name: toolName,
    label: "Delegate agent",
    description: "Run a task in a fresh session using a profile allowed by the current agent. Only the task you provide is sent to it.",
    defaultActive: false,
    exposure: "model-only",
    executionMode: "sequential",

    parameters: Type.Object({
      agent: Type.String({ description: "Name of the allowed subagent profile", minLength: 1, maxLength: 64 }),
      task: Type.String({ description: "Self-contained task and relevant context", minLength: 1, maxLength: 12000 }),
    }),
    async execute(_id, { agent, task }, signal, _onUpdate, ctx) {
      const childProfile = profiles.get(agent);
      if (!childProfile || !children().includes(agent)) {
        throw new Error(`Agent ${agent} is not an allowed subagent of ${active ?? "this session"}.`);
      }
      if (!task.trim() || task.includes("\0")) throw new Error("Provide a nonempty task without NUL characters.");
      const result = await runSubagent(pi, agent, childProfile, task, ctx, signal);
      return {
        content: [{ type: "text", text: result.text }],
        details: { agent },
        isError: result.isError,
      };
    },
  });
}
