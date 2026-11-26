import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allowedSubagents } from "./profiles.ts";
import { registerAgent } from "pi-subagents/agents";
import { getAgentDir, type ExtensionAPI, type ExtensionContext, truncateHead } from "@earendil-works/pi-coding-agent";
import type { Profile } from "./profiles.ts";

// Public pi-subagents event contracts. Separately installed Pi packages need not
// be resolvable as Node dependencies of this extension.
const registerEvent = "pi-subagents:runtime-agent-register:v1";
const eventPrefix = "prompt-template:subagent:";
const timeoutMs = 5 * 60 * 1000;

type Identity = { requestId: string; ownerRunId: string; nodeId: string };
type Reply = Identity & { status: string; error?: string; result?: { kind: "text"; text: string } };
type Registration = { dispose(): void };

export type AdapterNames = Record<string, string>;

/** Native Markdown discovery is also available in pi-subagents' child-safe executor. */
export function createAdapterNames(profiles: Map<string, Profile>): AdapterNames {
  const prefix = `roles-${randomUUID()}-`;
  return Object.fromEntries([...profiles].filter(([, p]) => p.enabled !== false && p.canBeSubagent !== false).map(([id]) => [id, prefix + id]));
}

export function registerChild(pi: ExtensionAPI, name: string, profile: Profile, profiles: Map<string, Profile>, adapters: AdapterNames, writeAdapter = true): Registration | undefined {
  // An explicit child extension carries this agent's identity and policy into every run.
  // Do not use process.env for identity: foreground children share a process.
  const source = `import agentProfiles from ${JSON.stringify(fileURLToPath(new URL("./index.ts", import.meta.url)))};\nexport default pi => agentProfiles(pi, ${JSON.stringify({ name, profiles: [...profiles], adapters })});\n`;
  const dir = join(tmpdir(), "pi-agent-roles-" + process.getuid?.());
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const entry = join(dir, createHash("sha256").update(source).digest("hex") + ".mjs");
  writeFileSync(entry, source, { mode: 0o600 });
  const request: {
    version: 1;
    name: string;
    definition: Record<string, unknown>;
    result?: { ok: true; registration: Registration } | { ok: false; error: Error };
  } = {
    version: 1,
    name,
    definition: {
      description: profile.description ?? `Agent profile: ${name}`,
      systemPrompt: profile.systemPrompt ?? "Complete the delegated task and report the result to the parent agent.",
      systemPromptMode: profile.systemPrompt ? "replace" : "append",
      model: profile.model ?? "inherit",
      thinking: profile.thinkingLevel,
      tools: [...(profile.tools ?? ["read", "bash", "edit", "write"]), ...(allowedSubagents(profiles, name).length ? ["subagent", "delegate_agent"] : [])],
      skills: [...(profile.skills ?? []), ...(profile.bundledSkills ?? []).map(skill => skill.name)],
      skillPath: (profile.bundledSkills ?? []).map(skill => skill.filePath),
      inheritSkills: false,
      extensions: [entry],
      allowNestedSubagents: allowedSubagents(profiles, name).length > 0,
      defaultAsync: false,
      defaultContext: "fresh",
    },
  };
  let adapterPath: string | undefined;
  if (writeAdapter) {
    const root = join(getAgentDir(), "agents");
    mkdirSync(root, { recursive: true });
    adapterPath = join(root, `${adapters[name]}.md`);
    const definition = { ...request.definition, name: adapters[name], advertise: false };
    const fields = Object.entries(definition).filter(([key, value]) => key !== "systemPrompt" && value !== undefined).map(([key, value]) => `${key}: ${JSON.stringify(Array.isArray(value) ? value.join(", ") : value)}`);
    writeFileSync(adapterPath, `---\n${fields.join("\n")}\n---\n${request.definition.systemPrompt}\n`, { flag: "wx", mode: 0o600 });
  }
  try {
    pi.events.emit(registerEvent, request);
    if (request.result && !request.result.ok) throw request.result.error;
    const registration = request.result?.ok ? request.result.registration : registerAgent({ pi, name, definition: request.definition as any });
    return { dispose() {
      registration.dispose();
      if (adapterPath) { unlinkSync(adapterPath); unlinkSync(entry); }
    } };
  } catch (error) {
    if (adapterPath) { unlinkSync(adapterPath); unlinkSync(entry); }
    throw error;
  }
}

export async function runSubagent(
  pi: ExtensionAPI,
  name: string,
  profile: Profile,
  task: string,
  ctx: ExtensionContext,
  signal: AbortSignal | undefined,
): Promise<{ text: string; isError: boolean }> {
  signal?.throwIfAborted();
  const identity: Identity = {
    requestId: randomUUID(),
    ownerRunId: ctx.sessionManager.getSessionId(),
    nodeId: randomUUID(),
  };
  const thinking = profile.thinkingLevel ?? ctx.thinkingLevel;
  const response = await new Promise<Reply>((resolve, reject) => {
    const matches = (payload: unknown): payload is Identity => {
      const value = payload as Partial<Identity> | undefined;
      return value?.requestId === identity.requestId && value.ownerRunId === identity.ownerRunId && value.nodeId === identity.nodeId;
    };
    const stop = (message: string) => {
      cleanup();
      reject(new Error(message));
      pi.events.emit(`${eventPrefix}cancel`, identity);
    };
    const unsubscribeStarted = pi.events.on(`${eventPrefix}started`, (payload) => {
      if (matches(payload)) clearTimeout(ackTimer);
    });
    const unsubscribeReply = pi.events.on(`${eventPrefix}response`, (payload) => {
      if (matches(payload)) {
        cleanup();
        resolve(payload as Reply);
      }
    });
    const ackTimer = setTimeout(
      () => stop("pi-subagents did not acknowledge foreground delegation. Check that it is enabled and compatible."),
      3000,
    );
    const deadline = setTimeout(() => stop("Subagent timed out"), timeoutMs + 5000);
    const abort = () => stop("Subagent cancelled");
    function cleanup() {
      clearTimeout(ackTimer);
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      unsubscribeStarted();
      unsubscribeReply();
    }
    signal?.addEventListener("abort", abort, { once: true });
    try {
      pi.events.emit(`${eventPrefix}request`, {
        ...identity,
        agent: name,
        task,
        cwd: ctx.cwd,
        context: "fresh",
        result: { kind: "text" },
        timeoutMs,
        artifacts: false,
        intercomBridge: { mode: "off" },
        ...(profile.model && { model: profile.model }),
        ...(thinking && { thinking }),
      });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
  const isError = response.status !== "completed";
  const text = isError ? response.error || `Subagent ${response.status}` : response.result?.text || "(no text)";
  const result = truncateHead(text, { maxBytes: 32 * 1024, maxLines: 1000 });
  return { isError, text: result.truncated ? `${result.content}\n\n[Subagent output truncated]` : result.content };
}
