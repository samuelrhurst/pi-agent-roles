# Pi Agent Roles

Pi starts with the `default` agent unless the session has a saved selection or `--agent-profile <id>` overrides it. Switch agents with `/agent <id>` without starting a new conversation. `/agent off` restores the captured Pi settings and stays off when that session resumes. To start with no agent, use `--agent-profile off`. Shift+Tab cycles agents; `/agent` or Ctrl+. opens the picker.

## Install

Requires Pi 1.6 or newer. `pi install npm:pi-agent-roles` (when published), or install this Git repository. The package bundles pinned versions of `pi-subagents` and `pi-web-access`. It loads both extensions and exposes the bundled `pi-subagents` skills and prompt templates, so no standalone Pi installs are needed.

For a local checkout, install dependencies first (Pi does not install dependencies for local paths):

```sh
npm install --legacy-peer-deps
pi install "$PWD"
```

Do not separately load another copy of these extensions. Web access may require provider configuration; consult pi-web-access's README. Its default tool names are used by the built-ins; if renamed in web-access settings, override the agent's tool list accordingly.

## Agent folders

Agents live in `agents/<id>/` in this package, `~/.pi/agent/agents/<id>/` for personal agents (or the custom Pi agent directory), and `.pi/agents/<id>/` in trusted projects. Discovery happens on startup, `/new`, and `/reload`. An `agent.json` defines a whole role and replaces any lower-priority definition and overrides for the same ID.

```text
foo/
  agent.json
  skills/
    my-workflow/
      SKILL.md
```

```json
{
  "description": "Implement changes with independent review",
  "canBeMainAgent": true,
  "canBeSubagent": true,
  "systemPrompt": "Read and follow the my-workflow skill.",
  "skills": ["a-global-skill"],
  "tools": ["read", "grep", "find", "ls", "bash", "edit", "write"],
  "subagents": ["code-review"]
}
```

The folder name is the ID (lowercase letters, digits, hyphens and underscores, starting with a letter or digit; `off` is reserved). Both availability booleans default to true. `enabled: false` disables an agent entirely.

`skills/` is discovered automatically; these skills are advertised and invokable only for their owning agent, and take precedence over same-named global skills. The `skills` array explicitly adds globally installed skills; omitted/empty means no global skills. Switching cannot erase instructions already read into the conversation. This is tool/skill selection, not a filesystem sandbox.

`subagents` omitted allows any enabled agent with `canBeSubagent: true`; `"disabled"` disables delegation; an array allows only those IDs (`[]` allows none). Main-session availability is independent of delegation eligibility. Generic pi-subagents calls in main sessions are blocked in favor of `delegate_agent`. Child native calls are restricted to allowed configured agent IDs, fresh context, and foreground execution; management, arbitrary inline definitions and workflow calls are blocked.

Optional fields: `model` (exact provider/model ID), `thinkingLevel`, `systemPrompt`, `tools`, `description`. Omitted model/thinking/tools restore the captured baseline in main sessions; child model/thinking inherit the current parent, and child tools use pi-subagents defaults. The usual project and personal overrides apply to `default`. If it is disabled or unavailable as a main agent, Pi starts without a role unless another role was selected. The old `agent-profiles.json`, `scope`, and its `defaultProfile` setting are no longer read; migrate entries into folders.

### Override settings without replacing a role

To tune the built-in `code-review` role, put this in `~/.pi/agent/agents/code-review/override.json`:

```json
{
  "thinkingLevel": "high"
}
```

Overrides apply to an existing role in built-in → personal → trusted project order. A trusted project can add its own `override.json` to replace just the fields it sets. Use either `agent.json` or `override.json` in each agent folder; if both exist, Pi warns and uses `agent.json`.

You can override any `agent.json` field. Omit a field to inherit it, supply a value to replace it, or use `null` to reset it to the behavior of an omitted field in a full definition. Lists replace rather than merge: for example, `"subagents": []` allows no delegates, while `"subagents": null` restores default delegation. The `skills` field controls global skills; bundled skills come from the winning `agent.json` folder. A `skills/` directory next to an `override.json` is ignored with a warning.

Malformed overrides or overrides without a base role warn and are skipped as a whole. A missing subagent reference warns and leaves that delegate unavailable without undoing the other changes. Run `/reload` after editing.

## Built-ins

`default`, `plan`, `build`, `debug`, `research`, `ask`, `brainstorming`, `code-review`, and `commit` retain their workflows. Their configs and bundled workflow skills now live in `agents/`. `default`, `brainstorming`, and `research` enable the standard web-search/fetch/content/source-check tools. `plan` uses `save_agent_plan` to create timestamped Markdown files under `.pi/plans/`. `/skill:pi-agent-management` provides configuration help when no agent is active, or when explicitly referenced by an agent.

## Delegation integration status

pi-subagents 0.90.0 provides a maximum delegation depth of 2 by default, configurable with `PI_SUBAGENT_MAX_DEPTH`. No competing depth setting is added here.

Nested delegation uses pi-subagents' supported native Markdown discovery without modifying pi-subagents. The extension generates private, session-unique `roles-<uuid>-<id>.md` adapters directly under the Pi user agent directory's `agents/` folder. Each carries the resolved agent config and a child extension containing the policy/skill snapshot. These are generated integration files, not user-editable agent definitions.

Child calls are checked against the current agent's configured IDs before translating to adapter names. Only fresh foreground tasks are allowed, so an agent cannot select arbitrary definitions, manage agents, or launch background work through this path. pi-subagents enforces nesting depth as usual. Adapters and their bootstrap files are removed when the owning session shuts down or replaces its registrations. Concurrent sessions use different names. An abrupt process termination may leave inert generated files; remove stale `roles-*.md` adapters only when no session is using them. Agents with filesystem/shell access are not sandboxed.

## Verification

`npm test` uses a mock model and real Pi sessions without model credentials. Dependencies must be installed. Integration tests cover nested delegation, per-parent allowlists, main-only exclusion, native depth enforcement, bundled skills/tool restrictions, and generated-adapter cleanup.
