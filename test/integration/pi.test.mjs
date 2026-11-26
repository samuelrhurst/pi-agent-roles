import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const extension = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const provider = fileURLToPath(new URL("../fixtures/mock-provider.ts", import.meta.url));
const subagents = process.env.PI_SUBAGENTS_EXTENSION ?? join(homedir(), ".pi", "agent", "npm", "node_modules", "pi-subagents", "index.js");
const installed = existsSync(subagents);

function setup(t, useSubagents = false, loadPackage = false) {
  const dir = mkdtempSync(join(tmpdir(), "pi-profile-integration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "workspace");
  mkdirSync(cwd);
  const agentDir = join(dir, "agent");
  mkdirSync(agentDir);
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({
    extensions: useSubagents ? [provider, subagents] : [provider],
    ...(loadPackage && { packages: [packageRoot] }),
  }));
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    lead: { model: "profile-test/first", thinkingLevel: "low", systemPrompt: "LEAD PROMPT", skills: ["alpha"], tools: ["read"], subagents: ["helper"] },
    helper: { model: "profile-test/second", thinkingLevel: "high", systemPrompt: "HELPER PROMPT", skills: [], tools: [] },
    other: {},
  }));
  for (const name of ["alpha", "beta"]) {
    const path = join(agentDir, "skills", name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "SKILL.md"), `---\nname: ${name}\ndescription: Test ${name} skill\n---\n${name} instructions\n`);
  }

  return {
    cwd,
    agentDir,
    run(...args) {
      const sessionArgs = args.includes("--session") ? [] : ["--no-session"];
      const extensionArgs = loadPackage ? [] : ["-e", extension];
      const result = spawnSync("pi", ["--mode", "json", ...sessionArgs, "--offline", "--model", "profile-test/first", ...extensionArgs, ...args], {
        cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_TELEMETRY: "0" },
        timeout: 30000, encoding: "utf8",
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
      const messages = result.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
        .filter((event) => event.type === "message_end").map((event) => event.message);
      return { messages, stderr: result.stderr };
    },
  };
}

const assistantResponses = (messages) => messages.filter((message) => message.role === "assistant")
  .flatMap((message) => message.content.filter((part) => part.type === "text").map((part) => JSON.parse(part.text)));

test("the Pi package ships an invokable profile management skill", (t) => {
  const { run } = setup(t, false, true);
  const { messages, stderr } = run("/skill:pi-agent-management", "/agent helper", "/skill:pi-agent-management");
  const responses = assistantResponses(messages);
  assert.equal(responses.length, 1);
  assert.match(responses[0].text, /<skill name="pi-agent-management"/);
  assert.match(responses[0].text, /Add, change, or remove a profile/);
  assert.match(stderr, /Skill pi-agent-management is not enabled for helper/);
});

test("a profile can select the bundled grilling skill without a separate install", (t) => {
  const { agentDir, run } = setup(t, false, true);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    brainstorming: { skills: ["grilling"], tools: ["read"] },
  }));
  const { messages } = run("--agent-profile", "brainstorming", "/skill:grilling");
  const [response] = assistantResponses(messages);
  assert.match(response.text, /<skill name="grilling"/);
  assert.match(response.text, /design tree/);
  assert.match(response.prompt, /Grill the user relentlessly/);
});

test("built-in profiles are available with their bundled skills and expected tool sets", (t) => {
  const { run } = setup(t, false, true);
  const names = ["default", "plan", "build", "debug", "research", "ask", "brainstorming", "code-review", "commit"];
  const skills = [undefined, "implementation-plan", "implement-and-verify", "diagnosing-bugs", "research-question", "read-only-qa", "grilling", "review-diff", "compose-commits"];
  const { messages, stderr } = run("without a profile", ...names.flatMap((name) => [`/agent ${name}`, "check"]));
  assert.doesNotMatch(stderr, /Unknown agent profile|Install and enable a compatible pi-subagents/);
  const [off, ...responses] = assistantResponses(messages);
  assert.equal(responses.length, names.length);
  assert.deepEqual(responses[0].tools, off.tools);
  assert.equal(responses[0].prompt, off.prompt);
  for (const [index, response] of responses.entries()) {
    const name = names[index];
    if (skills[index]) {
      assert.ok(response.prompt.includes(`follow the ${skills[index]} skill`), name);
      assert.ok(response.prompt.includes(`/skills/${skills[index]}/SKILL.md`), name);
    }
    assert.equal(response.tools.includes("write"), ["default", "build", "debug"].includes(name), name);
    assert.equal(response.tools.includes("edit"), ["default", "build", "debug"].includes(name), name);
    assert.equal(response.tools.includes("bash") || response.tools.includes("powershell"),
      ["default", "build", "debug", "code-review", "commit"].includes(name), name);
    assert.equal(response.tools.includes("save_agent_plan"), name === "plan", name);
    assert.equal(response.model, off.model);
    assert.equal(response.reasoning, off.reasoning);
  }
});

test("plan writes timestamped Markdown files without overwriting or accepting topic paths", (t) => {
  const { cwd, run } = setup(t, false, true);
  const { messages } = run("--agent-profile", "plan", "save plan example", "save plan example", "save plan ../outside", "/agent ask", "save plan outside");
  const [first, second, traversal, denied] = messages.filter((message) => message.role === "toolResult");
  for (const saved of [first, second]) {
    assert.equal(saved.isError, false, saved.content[0].text);
    assert.match(saved.details.path, /^\.pi[/\\]plans[/\\]\d{4}-\d{2}-\d{2}_\d{6}-example(?:-\d+)?\.md$/);
    assert.equal(readFileSync(join(cwd, saved.details.path), "utf8"), "# Test plan\n\n1. Make the change.\n");
  }
  assert.notEqual(first.details.path, second.details.path);
  assert.equal(traversal.isError, true);
  assert.match(traversal.content[0].text, /not a file path/);
  assert.equal(denied.isError, true);
});

test("plan rejects a plans directory linked outside the workspace", { skip: process.platform === "win32" }, (t) => {
  const { cwd, agentDir, run } = setup(t, false, true);
  mkdirSync(join(cwd, ".pi"));
  symlinkSync(agentDir, join(cwd, ".pi", "plans"), "dir");
  const { messages } = run("--no-approve", "--agent-profile", "plan", "save plan example");
  const result = messages.find((message) => message.role === "toolResult");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Plan storage must be a real directory/);
});

test("personal and trusted project config can disable or replace built-ins", (t) => {
  const { cwd, agentDir, run } = setup(t, false, true);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({ plan: { enabled: false } }));
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi", "agent-profiles.json"), JSON.stringify({ plan: { systemPrompt: "MY PLANNING PROFILE", tools: [] } }));
  const disabled = run("--no-approve", "--agent-profile", "plan", "check");
  assert.match(disabled.stderr, /Agent profile is disabled: plan/);
  const [custom] = assistantResponses(run("--approve", "--agent-profile", "plan", "check").messages);
  assert.match(custom.prompt, /MY PLANNING PROFILE/);
  assert.deepEqual(custom.tools, []);
});

test("build can delegate to the built-in code reviewer", { skip: !installed }, (t) => {
  const { run } = setup(t, true, true);
  const { messages, stderr } = run("--agent-profile", "build", "delegate code-review");
  const result = messages.find((message) => message.role === "toolResult");
  assert.ok(result, stderr);
  assert.equal(result.isError, false, result.content[0].text);
  const child = JSON.parse(result.content[0].text);
  assert.match(child.prompt, /follow the review-diff skill/);
  assert.match(child.prompt, /Do not edit files/);
  assert.match(child.prompt, /review-diff\/SKILL\.md/);
  assert.ok(!child.tools.includes("write") && !child.tools.includes("edit"));
});

test("switching profiles updates model, thinking, prompt, skills, and tools", (t) => {
  const { run } = setup(t);
  const { messages, stderr } = run("--agent-profile", "lead", "/skill:beta", "first", "/agent helper", "second", "/agent off", "third");
  assert.match(stderr, /Skill beta is not enabled/);
  const assistants = messages.filter((message) => message.role === "assistant");
  assert.deepEqual(assistants.map((item) => item.model), ["first", "second", "first"]);
  const [lead, helper, off] = assistantResponses(messages);
  assert.match(lead.prompt, /LEAD PROMPT/);
  assert.match(lead.prompt, /Test alpha skill/);
  assert.doesNotMatch(lead.prompt, /Test beta skill/);
  assert.deepEqual(lead.tools, ["read"]);
  assert.equal(lead.reasoning, "low");
  assert.match(helper.prompt, /HELPER PROMPT/);
  assert.doesNotMatch(helper.prompt, /LEAD PROMPT|available_skills/);
  assert.deepEqual(helper.tools, []);
  assert.equal(helper.reasoning, "high");
  assert.doesNotMatch(off.prompt, /HELPER PROMPT/);
  assert.ok(off.tools.includes("write"));
});

test("delegation applies the child profile in a fresh transcript and rejects disallowed agents", { skip: !installed }, (t) => {
  const { run } = setup(t, true);
  const { messages } = run("--agent-profile", "lead", "delegate other", "delegate helper");
  const [denied, allowed] = messages.filter((message) => message.role === "toolResult");
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /not an allowed subagent/);
  assert.equal(allowed.isError, false, allowed.content[0].text);
  const child = JSON.parse(allowed.content[0].text);
  assert.match(child.prompt, /HELPER PROMPT/);
  assert.doesNotMatch(child.prompt, /LEAD PROMPT/);
  assert.match(child.text, /report child setup/);
  assert.doesNotMatch(child.text, /delegate other/);
  assert.equal(child.reasoning, "high");
  assert.equal(child.model, "second");
  assert.deepEqual(child.tools, []);
  assert.equal(child.pid, assistantResponses(messages)[0].pid, "foreground child runs in the parent process");
});

test("a profile with its own children cannot silently run as a leaf", { skip: !installed }, (t) => {
  const { agentDir, run } = setup(t, true);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    lead: { subagents: ["helper"] },
    helper: { subagents: ["other"] },
    other: {},
  }));
  const { messages, stderr } = run("--agent-profile", "lead", "check");
  assert.match(stderr, /foreground API only runs leaves/);
  assert.ok(!assistantResponses(messages)[0].tools.includes("delegate_agent"));
});

test("delegation remains unavailable without pi-subagents", (t) => {
  const { run } = setup(t);
  const { messages, stderr } = run("--agent-profile", "lead", "check");
  assert.match(stderr, /Install and enable a compatible pi-subagents/);
  assert.ok(!assistantResponses(messages)[0].tools.includes("delegate_agent"));
});

test("a configured default applies to fresh sessions, while flags and saved choices win", (t) => {
  const { agentDir, cwd, run } = setup(t);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "lead",
    lead: { systemPrompt: "DEFAULT LEAD" },
    helper: { systemPrompt: "EXPLICIT HELPER" },
  }));
  const [fresh] = assistantResponses(run("check").messages);
  assert.match(fresh.prompt, /DEFAULT LEAD/);
  const [flag] = assistantResponses(run("--agent-profile", "helper", "check").messages);
  assert.match(flag.prompt, /EXPLICIT HELPER/);
  const [off] = assistantResponses(run("--agent-profile", "off", "check").messages);
  assert.doesNotMatch(off.prompt, /DEFAULT LEAD/);

  const session = join(cwd, "saved.jsonl");
  run("--session", session, "/agent helper", "record");
  const [saved] = assistantResponses(run("--session", session, "check").messages);
  assert.match(saved.prompt, /EXPLICIT HELPER/);
  run("--session", session, "/agent off", "record off");
  const [savedOff] = assistantResponses(run("--session", session, "check").messages);
  assert.doesNotMatch(savedOff.prompt, /DEFAULT LEAD|EXPLICIT HELPER/);
});

test("trusted projects can turn off the user default without deleting any profiles", (t) => {
  const { agentDir, cwd, run } = setup(t);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({ defaultProfile: "lead", lead: { systemPrompt: "DEFAULT LEAD" } }));
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi", "agent-profiles.json"), JSON.stringify({ defaultProfile: "off" }));
  const [untrusted] = assistantResponses(run("--no-approve", "check").messages);
  const [trusted, explicit] = assistantResponses(run("--approve", "check", "/agent lead", "check").messages);
  assert.match(untrusted.prompt, /DEFAULT LEAD/);
  assert.doesNotMatch(trusted.prompt, /DEFAULT LEAD/);
  assert.match(explicit.prompt, /DEFAULT LEAD/);
});

test("disabled profiles cannot be selected by default, command, or flag", (t) => {
  const { agentDir, run } = setup(t);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "helper",
    helper: { enabled: false, systemPrompt: "DISABLED HELPER" },
  }));
  const { messages, stderr } = run("check", "/agent helper", "check again");
  assert.match(stderr, /Could not activate helper: Agent profile is disabled/);
  const responses = assistantResponses(messages);
  assert.equal(responses.length, 2);
  for (const response of responses) assert.doesNotMatch(response.prompt, /DISABLED HELPER/);
  const flagged = run("--agent-profile", "helper", "check");
  assert.deepEqual(flagged.messages, []);
  assert.match(flagged.stderr, /Agent profile is disabled/);
});

test("a disabled saved profile restores the baseline instead of the startup default", (t) => {
  const { agentDir, cwd, run } = setup(t);
  const session = join(cwd, "saved.jsonl");
  run("--session", session, "/agent helper", "record");
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "lead",
    lead: { systemPrompt: "DEFAULT LEAD" },
    helper: { enabled: false, systemPrompt: "DISABLED HELPER" },
  }));
  const { messages, stderr } = run("--session", session, "resume");
  assert.match(stderr, /Agent profile is disabled/);
  const [off] = assistantResponses(messages);
  assert.doesNotMatch(off.prompt, /DEFAULT LEAD|DISABLED HELPER|HELPER PROMPT/);
  assert.equal(off.model, "first");
  assert.ok(off.tools.includes("write"));
});

test("disabled subagents cannot be delegated to even when listed", { skip: !installed }, (t) => {
  const { agentDir, run } = setup(t, true);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "lead",
    lead: { subagents: ["helper", "other"] },
    helper: { enabled: false },
    other: { enabled: true },
  }));
  const { messages } = run("delegate helper");
  const result = messages.find((message) => message.role === "toolResult");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /not an allowed subagent/);
  const [lead] = assistantResponses(messages);
  assert.match(lead.prompt, /Profiles available via delegate_agent: other\./);
});

test("a subagent-only profile cannot be selected as the default, by command, or by flag", (t) => {
  const { agentDir, run } = setup(t);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "helper",
    helper: { scope: "subagent", systemPrompt: "CHILD PROMPT" },
    lead: { scope: "main", systemPrompt: "MAIN PROMPT" },
  }));
  const { messages, stderr } = run("check", "/agent lead", "/agent helper", "check again");
  assert.match(stderr, /Could not activate helper: Agent profile is subagent-only/);
  assert.equal((stderr.match(/Agent profile is subagent-only/g) ?? []).length, 2);
  const [base, lead] = assistantResponses(messages);
  assert.doesNotMatch(base.prompt, /CHILD PROMPT|MAIN PROMPT/);
  assert.match(lead.prompt, /MAIN PROMPT/);
  assert.doesNotMatch(lead.prompt, /CHILD PROMPT/);
  const flagged = run("--agent-profile", "helper", "check");
  assert.deepEqual(flagged.messages, []);
  assert.match(flagged.stderr, /Agent profile is subagent-only/);
});

test("a main-only parent can delegate to a subagent-only profile but not to a main-only profile", { skip: !installed }, (t) => {
  const { agentDir, run } = setup(t, true);
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({
    defaultProfile: "lead",
    lead: { scope: "main", subagents: ["helper", "other"] },
    helper: { scope: "subagent", systemPrompt: "CHILD PROMPT" },
    other: { scope: "main" },
  }));
  const { messages, stderr } = run("delegate other", "delegate helper");
  assert.match(stderr, /lists main-only profile other as a subagent/);
  const [denied, allowed] = messages.filter((message) => message.role === "toolResult");
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /not an allowed subagent/);
  assert.equal(allowed.isError, false, allowed.content[0].text);
  assert.match(JSON.parse(allowed.content[0].text).prompt, /CHILD PROMPT/);
  assert.match(assistantResponses(messages)[0].prompt, /Profiles available via delegate_agent: helper\./);
});

test("a saved profile that becomes subagent-only restores the main session baseline", (t) => {
  const { agentDir, cwd, run } = setup(t);
  const session = join(cwd, "saved.jsonl");
  run("--session", session, "/agent helper", "record");
  writeFileSync(join(agentDir, "agent-profiles.json"), JSON.stringify({ helper: { scope: "subagent" } }));
  const { messages, stderr } = run("--session", session, "resume");
  assert.match(stderr, /Agent profile is subagent-only/);
  const [off] = assistantResponses(messages);
  assert.doesNotMatch(off.prompt, /HELPER PROMPT/);
  assert.equal(off.model, "first");
  assert.ok(off.tools.includes("write"));
});

test("only a trusted project can override profiles", (t) => {
  const { cwd, run } = setup(t);
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi", "agent-profiles.json"), JSON.stringify({ lead: { systemPrompt: "PROJECT PROMPT" } }));
  const [untrusted] = assistantResponses(run("--no-approve", "--agent-profile", "lead", "check").messages);
  const [trusted] = assistantResponses(run("--approve", "--agent-profile", "lead", "check").messages);
  assert.match(untrusted.prompt, /LEAD PROMPT/);
  assert.match(trusted.prompt, /PROJECT PROMPT/);
});

test("an invalid explicit startup profile does not send the task with default settings", (t) => {
  const { run } = setup(t);
  const result = run("--agent-profile", "missing", "check");
  assert.deepEqual(result.messages, []);
  assert.match(result.stderr, /Unknown agent profile: missing/);
});

test("a saved session restores its profile and its baseline", (t) => {
  const { cwd, run } = setup(t);
  const session = join(cwd, "saved.jsonl");
  run("--session", session, "/agent helper", "record this session");
  const { messages } = run("--session", session, "resume", "/agent off", "after reset");
  const [restored, reset] = assistantResponses(messages);
  assert.match(restored.prompt, /HELPER PROMPT/);
  assert.deepEqual(restored.tools, []);
  assert.doesNotMatch(reset.prompt, /HELPER PROMPT/);
  assert.ok(reset.tools.includes("write"));
});

test("a malformed trusted override cannot silently select the user profile it replaces", (t) => {
  const { cwd, run } = setup(t);
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi", "agent-profiles.json"), JSON.stringify({ lead: { subagents: "*" } }));
  const result = run("--approve", "--agent-profile", "lead", "check");
  assert.deepEqual(result.messages, []);
  assert.match(result.stderr, /subagents must be an array of exact names/);
  assert.match(result.stderr, /Unknown agent profile: lead/);
});
