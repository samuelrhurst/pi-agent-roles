---
name: pi-agent-management
description: Define, add, edit, disable, or remove Pi agent profiles. Use for startup defaults, profile scopes, skill and tool selection, and subagent allowlists in agent-profiles.json.
---

# Manage Pi agent profiles

## Choose the config file

- Personal: `~/.pi/agent/agent-profiles.json`, or `agent-profiles.json` in `$PI_CODING_AGENT_DIR` if set.
- Project: `.pi/agent-profiles.json` in the working directory. Pi only loads it for a trusted project. A project entry replaces the entire same-named personal or built-in profile. Personal entries likewise replace built-ins; fields are not merged.

Read the existing config before editing. If it is unclear which scope the user wants, ask. Preserve unrelated entries and use valid JSON (no comments or trailing commas). Do not put credentials in the profile file.

## Define profiles

The top-level object maps profile names to definitions, with an optional `defaultProfile` setting. Names start with a lowercase letter or digit, may also contain hyphens and underscores, and are at most 64 characters. `off` is reserved.

```json
{
  "defaultProfile": "lead",
  "lead": {
    "scope": "main",
    "description": "Implement changes and request independent reviews",
    "thinkingLevel": "medium",
    "systemPrompt": "Make focused, tested changes.",
    "subagents": ["reviewer"]
  },
  "reviewer": {
    "scope": "subagent",
    "description": "Review diffs without editing files",
    "tools": ["read", "grep", "find", "ls"],
    "skills": ["code-review"]
  }
}
```

All profile fields are optional:

- `description` is shown in `/agent` autocomplete.
- `model` is an exact `provider/model-id` from the user's Pi model catalog. Omit it if no specific model was requested.
- `thinkingLevel` is `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`, subject to the model's capabilities.
- `systemPrompt` replaces the base instructions; Pi still supplies its project context and tool declarations.
- `tools` and `skills` are arrays of exact names. A skill name comes from its `SKILL.md` frontmatter. For example, create `code-review` in Pi's personal or trusted project `skills` directory before referencing it. Omission keeps the normal selection; `[]` selects none for that field.
- `enabled: false` keeps the definition but prevents selection and delegation. Omit it or set `true` to re-enable the profile.
- `scope` is `main`, `subagent`, or `both` (the default). A `main` profile may delegate but cannot be delegated to. A `subagent` profile is hidden from the main picker, cycle, and autocomplete and cannot be selected as a main profile.
- `subagents` lists the exact enabled leaf profile names the main profile can delegate to. Delegation requires `pi-subagents`. A leaf has no subagents of its own. Omit the list or use `[]` to disable delegation.

## Add, change, or remove a profile

1. To add or edit, update the named entry. Check that its model, skills, tools, and subagent names match the user's Pi setup. If the user requests a startup default, set `defaultProfile` to an enabled main-selectable profile. Use `"defaultProfile": "off"` to clear the default, including an inherited personal default in project config. A saved session selection takes precedence over the default.
2. To keep a profile for later, set `enabled: false`. If it is the startup default, change or clear `defaultProfile` as well. To remove a profile permanently, delete its entry and update any `defaultProfile` or `subagents` references to it. Check both config scopes when relevant: deleting an override can expose a same-named personal or built-in profile. Disable it instead if the user wants it to stay unavailable.
3. Validate the edited JSON and tell the user to run `/reload`. Use `/agent` to check the picker, `/agent <name>` to select a main profile, or `/agent off` to return to the session's previous settings. Use a fresh session to check the startup default.

If this skill stops appearing after a profile switch, check that profile's `skills` list. Add `pi-agent-management` to the list if desired, or run `/agent off` before invoking `/skill:pi-agent-management` again.
