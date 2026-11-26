---
name: pi-agent-management
description: Add, change, or remove folder-based Pi agents.
---

# Manage agents

Agents are self-contained directories named by agent ID. Inspect the package README and existing agents before changing configuration.

- Personal: `~/.pi/agent/agents/<id>/agent.json` (respect a custom Pi agent directory).
- Project: `.pi/agents/<id>/agent.json`, loaded only for trusted projects.
- Built-ins: `agents/<id>/agent.json` in pi-agent-roles.

Configuration resolves built-in → personal → trusted project. `agent.json` replaces the whole role, including lower-priority overrides. To tune an existing role instead, use `override.json` in its personal or trusted project folder (e.g. `~/.pi/agent/agents/code-review/override.json` with `{ "thinkingLevel": "high" }`). Use one config file per folder; if both exist, the loader warns and uses `agent.json`.

An override can change any supported config field. Omit to inherit, supply a value to replace the entire field (lists never merge), or use `null` to reset to the role's normal behavior for an omitted field. For instance, `"subagents": []` allows no delegates, while `"subagents": null` restores default delegation. Invalid configs and overrides with no base role warn and are skipped. Missing delegate references warn without rejecting the rest of the config. Run `/reload` after changes.

Config supports `description`, `enabled`, `canBeMainAgent`, `canBeSubagent`, `model`, `thinkingLevel`, `systemPrompt`, `tools`, `skills`, and `subagents`. Both availability booleans default true. Use `enabled: false` to disable. The folder name is the agent ID; `off` is reserved.

Put private workflow skills in `<id>/skills/<skill-name>/SKILL.md` beside the full `agent.json`; these are automatically discovered and only advertised/invokable for that agent. The `skills` config field lists additional global skill names and can be overridden. A `skills/` directory in an override-only folder is ignored with a warning. Bundled names override global names for the owner.

Delegation: omit `subagents` to allow all eligible subagents, use `"disabled"` to disable, or supply an allowlist array. Child availability is independent of main availability. Nested delegation uses generated native Markdown adapters and retains pi-subagents' depth limit. Files named `roles-<uuid>-<id>.md` directly under the personal agents directory are temporary integration files: do not edit them as user configs or remove them while sessions are running.

Do not create `agent-profiles.json` or use `scope`. For migration, create one folder per former entry, replace scope with two booleans, and move workflow skills into each owning folder. Use the startup flag or saved session selection instead of the removed `defaultProfile` setting.
