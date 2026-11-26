import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const extension = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const provider = fileURLToPath(new URL("../fixtures/mock-provider.ts", import.meta.url));
const subagents = process.env.PI_SUBAGENTS_EXTENSION ?? join(packageRoot, "node_modules", "pi-subagents", "bundle", "index.js");
const installed = existsSync(subagents);

function setup(t, useSubagents = false, loadPackage = false, extraEnv = {}) {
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
  put(agentDir, "lead", { model: "profile-test/first", thinkingLevel: "low", systemPrompt: "LEAD PROMPT", skills: ["alpha"], tools: ["read"], subagents: ["helper"] });
  put(agentDir, "helper", { model: "profile-test/second", thinkingLevel: "high", systemPrompt: "HELPER PROMPT", tools: [], subagents: "disabled" });
  put(agentDir, "other", { subagents: "disabled" });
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
        cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_TELEMETRY: "0", PI_SUBAGENT_MAX_DEPTH: "2", ...extraEnv },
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


function put(root, name, config) {
  const dir = join(root, "agents", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "agent.json"), JSON.stringify(config));
  return dir;
}
function skill(dir, name, text) {
  const root = join(dir, "skills", name);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "SKILL.md"), `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`);
}
test("switching updates model, thinking, prompt, tools and global skills", t => {
 const {run} = setup(t);
 const responses = assistantResponses(run("--agent-profile", "lead", "check", "/agent helper", "check").messages);
 assert.match(responses[0].prompt, /LEAD PROMPT/);
 assert.match(responses[0].prompt, /alpha/);
 assert.doesNotMatch(responses[0].prompt, /Test beta/);
 assert.equal(responses[1].model, "second");
 assert.match(responses[1].prompt, /HELPER PROMPT/);
 assert.deepEqual(responses[1].tools, []);
});
test("bundled skills are private, override global names, and are invokable", t => {
 const {agentDir, run} = setup(t);
 const dir = put(agentDir, "private", {subagents:"disabled", skills:["alpha"]});
 skill(dir, "alpha", "PRIVATE ALPHA");
 const out = run("--agent-profile", "private", "/skill:alpha", "/agent helper", "/skill:alpha");
 const responses = assistantResponses(out.messages);
 assert.equal(responses.length, 1);
 assert.match(responses[0].text, /PRIVATE ALPHA/);
 assert.match(responses[0].prompt, /PRIVATE ALPHA/);
 assert.match(out.stderr, /Skill alpha is not enabled for helper/);
});
test("project agents require trust and replace personal agents", t => {
 const {cwd, agentDir, run} = setup(t);
 put(join(cwd, ".pi"), "helper", {systemPrompt:"PROJECT", subagents:"disabled"});
 assert.match(assistantResponses(run("--no-approve", "--agent-profile","helper","check").messages)[0].prompt,/HELPER PROMPT/);
 assert.match(assistantResponses(run("--approve", "--agent-profile","helper","check").messages)[0].prompt,/PROJECT/);
 put(agentDir,"bad",{scope:"main"});
 assert.match(run("check").stderr,/unknown field scope/);
});
test("availability booleans default true and main selection rejects false", t => {
 const {agentDir, run} = setup(t);
 put(agentDir,"onlychild",{canBeMainAgent:false});
 assert.match(run("--agent-profile","onlychild","check").stderr,/subagent-only/);
 assert.ok(assistantResponses(run("--agent-profile","other","check").messages).length);
});
test("built-in bundled skills and web tools load from package", t => {
 const {run} = setup(t,false,true);
 const out=run("--agent-profile","brainstorming","/skill:grilling");
 const response=assistantResponses(out.messages)[0];
 assert.match(response.text,/design tree/);
 assert.ok(response.tools.includes("web_search"),out.stderr);
 assert.ok(!response.tools.includes("subagent"));
 for(const name of ["research","default"]) assert.ok(assistantResponses(run("--agent-profile",name,"check").messages)[0].tools.includes("web_search"));
});
test("delegation uses child config and rejects agents outside list",t=>{
 const {run}=setup(t,true);
 const out=run("--agent-profile","lead","delegate helper","delegate other");
 const results=out.messages.filter(m=>m.role==="toolResult");
 assert.equal(results[0].isError,false,results[0].content[0].text);
 assert.match(results[0].content[0].text,/HELPER PROMPT/);
 assert.equal(results[1].isError,true);
});
test("delegation defaults to all eligible agents and disabled prevents it",t=>{
 const {agentDir,run}=setup(t,true);
 put(agentDir,"open",{});
 put(agentDir,"nochild",{canBeSubagent:false});
 let out=run("--agent-profile","open","delegate helper","delegate nochild");
 const results=out.messages.filter(m=>m.role==="toolResult");
 assert.equal(results[0].isError,false,results[0].content[0].text);
 assert.equal(results[1].isError,true);
 out=run("--agent-profile","helper","delegate other");
 assert.equal(out.messages.find(m=>m.role==="toolResult").isError,true);
});

test("nested delegation A -> B -> C uses each agent policy",t=>{
 const {agentDir,run}=setup(t,true);
 put(agentDir,"helper",{systemPrompt:"MIDDLE",subagents:["other"]});
 const out=run("--agent-profile","lead","delegate helper then delegate other");
 const result=out.messages.find(m=>m.role==="toolResult");
 assert.equal(result.isError,false,result.content[0].text);
 const middle=JSON.parse(result.content[0].text);
 assert.equal(middle.results[0].isError,false,JSON.stringify(middle.results));
 assert.ok(!readdirSync(join(agentDir,"agents")).some(name=>name.startsWith("roles-")), "session adapters are cleaned up");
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

test("nested calls reject disallowed, main-only, and unknown targets", t => {
 const {agentDir,run}=setup(t,true);
 put(agentDir,"helper",{subagents:["other"]});
 put(agentDir,"mainonly",{canBeSubagent:false});
 for(const target of ["lead","mainonly","missing"]) {
   const out=run("--agent-profile","lead",`delegate helper then delegate ${target}`);
   const result=out.messages.find(m=>m.role==="toolResult");
   assert.equal(result.isError,false,result.content[0].text);
   const middle=JSON.parse(result.content[0].text);
   assert.equal(middle.results[0].isError,true,JSON.stringify(middle.results));
   assert.match(JSON.stringify(middle.results),/allowed configured agent/);
 }
});
test("nested calls use pi-subagents depth cap", t=>{
 const {agentDir,run}=setup(t,true,false,{PI_SUBAGENT_MAX_DEPTH:"1"});
 put(agentDir,"helper",{subagents:["other"]});
 const out=run("--agent-profile","lead","delegate helper then delegate other");
 const middle=JSON.parse(out.messages.find(m=>m.role==="toolResult").content[0].text);
 assert.equal(middle.results[0].isError,true,JSON.stringify(middle.results));
 assert.match(JSON.stringify(middle.results),/depth/i);
});
test("nested agents carry their own bundled skills and tool restrictions", t=>{
 const {agentDir,run}=setup(t,true);
 put(agentDir,"helper",{subagents:["other"],tools:["read"]});
 const last=put(agentDir,"other",{subagents:"disabled",tools:["read"],systemPrompt:"FINAL AGENT"});
 skill(last,"private-final","PRIVATE FINAL SKILL");
 const out=run("--agent-profile","lead","delegate helper then delegate other");
 const middle=JSON.parse(out.messages.find(m=>m.role==="toolResult").content[0].text);
 assert.equal(middle.results[0].isError,false,JSON.stringify(middle.results));
 const text=JSON.stringify(middle.results[0].content);
 assert.match(text,/FINAL AGENT/);
 assert.match(text,/PRIVATE FINAL SKILL/);
});
