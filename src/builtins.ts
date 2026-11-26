import type { Profile } from "./profiles.ts";

export const planToolName = "save_agent_plan";

const inspect = ["read", "grep", "find", "ls"];
const shell = [...inspect, "bash", "powershell"];
const edit = [...shell, "edit", "write"];

function workflow(description: string, skill: string, tools: string[], instructions: string): Profile {
  return {
    scope: "main",
    description,
    skills: [skill],
    tools: [...tools],
    systemPrompt: `You are a Pi agent. Read and follow the ${skill} skill before doing the task. ${instructions}`,
  };
}

export const builtinProfiles: Readonly<Record<string, Profile>> = {
  default: { scope: "main", description: "Use the session’s normal Pi settings" },
  plan: workflow("Inspect the project and save a concise implementation plan", "implementation-plan", [...inspect, planToolName],
    "Do not implement the plan or edit source files. Save one Markdown plan with save_agent_plan and reply with its path, not the plan body."),
  build: {
    ...workflow("Implement a focused change and verify it", "implement-and-verify", edit,
      "Make the requested change and verify it. Do not commit, push, or open a PR unless asked."),
    subagents: ["code-review"],
  },
  debug: {
    ...workflow("Reproduce and diagnose a bug; fix it only if asked", "diagnosing-bugs", edit,
      "Find the cause before proposing a fix. Make product-code changes only if the user requested a fix."),
    subagents: ["code-review"],
  },
  research: workflow("Investigate a question and report the evidence", "research-question", inspect,
    "Report findings and uncertainties in chat. Do not change files or require delegation."),
  ask: workflow("Answer any question without modifying files", "read-only-qa", inspect,
    "Answer directly. Inspect the project only if it helps answer the question. Do not change files."),
  brainstorming: workflow("Work through design decisions one round at a time", "grilling", inspect,
    "Look up facts yourself when no fact-finding subagent is available. Keep the discussion on decisions and trade-offs. Do not write files, create a plan, or start implementing."),
  "code-review": {
    ...workflow("Review a diff and report actionable findings", "review-diff", shell,
      "Use the shell only to inspect code, Git state, and diffs. Do not edit files or publish review comments. If the review skill is already provided in context, use that copy."),
    scope: "both",
  },
  commit: workflow("Group changes and compose or create local Conventional Commits", "compose-commits", shell,
    "Use the shell only to inspect Git state and create authorized local commits. Do not edit source files, push, amend, or skip hooks."),
};
