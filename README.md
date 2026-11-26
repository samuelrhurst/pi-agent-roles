# Pi Agent Roles

Switch model, thinking level, prompt, skills, and tools together without starting a new Pi conversation. Use the same profiles for delegated tasks in fresh conversations.

## Install

Requires Pi 1.6 or newer. From this repository:

```sh
pi install "$PWD"
```

To try it without installing: `pi -e ./src/index.ts --skill ./skills`.

The installed package includes the workflow skills below, plus `pi-agent-management`:

- **`pi-agent-management`** — Run `/skill:pi-agent-management` for help adding, editing, disabling, or removing profiles.
- **`grilling`** — Run `/skill:grilling` to stress-test an idea, or set `"skills": ["grilling"]` on a brainstorming profile. This is a bundled copy of [Matt Pocock's `grilling` skill](https://github.com/mattpocock/skills/blob/6f7f7831a625f040a8e06a0e7954826b87ce775a/skills/productivity/grilling/SKILL.md), with its [MIT license](skills/grilling/LICENSE). No separate skill install is needed. The upstream skill asks for a subagent when it needs to look up facts; bundling the skill does not enable delegation.

If your active profile restricts skills, include the skill name in its `skills` list or switch to `/agent off` first.

Profile switching works on its own. For delegation, also install [pi-subagents](https://github.com/nicobailon/pi-subagents) (tested with `0.77.0`):

```sh
pi install npm:pi-subagents@0.77.0
```

## Built-in profiles

Select one with `/agent <name>`. The specialized profiles use bundled skills; none require a separate skill install or pin a model or thinking level.

| Profile | Bundled skill | Workflow |
| --- | --- | --- |
| `default` | — | Use normal Pi settings. This profile isn't automatically selected. |
| `plan` | `implementation-plan` | Inspect the project and save one concise Markdown plan. Reply with its path. |
| `build` | `implement-and-verify` | Make focused changes, verify them, and report what passed. |
| `debug` | `diagnosing-bugs` | Reproduce and isolate a bug. Fix it only when asked. |
| `research` | `research-question` | Investigate a question, cite evidence, and report uncertainty. |
| `ask` | `read-only-qa` | Answer general or project questions without write, edit, or shell tools. |
| `brainstorming` | `grilling` | Work through decisions and stop at agreement. |
| `code-review` | `review-diff` | Inspect a diff and report findings without fixing them. |
| `commit` | `compose-commits` | Group changes by intent and propose Conventional Commits. Create local commits only when asked or approved. |

The built-in `plan` profile has no general write, edit, or shell tools. Its `save_agent_plan` tool creates a new `.pi/plans/YYYY-MM-DD_HHMMSS-<topic>.md` file (UTC) and never overwrites an existing file. It does not accept arbitrary paths. `research` uses local read/search tools by default; override its profile to add the exact name of a configured read-only web tool.

`code-review` is available in both the main session and as a subagent; the other built-ins are main-only. `build` and `debug` can delegate to `code-review` if pi-subagents is installed. `code-review` and `commit` have shell access for Git, not a filesystem sandbox.

## Define or override profiles

Create `~/.pi/agent/agent-profiles.json` (or put it in your custom Pi agent directory). A **trusted** project can put overrides in `.pi/agent-profiles.json` in the working directory. Personal entries replace same-named built-ins, and project entries replace same-named personal or built-in entries. Profiles are replaced in full, not merged field by field. To disable a built-in without replacing its workflow, use an entry such as `"commit": { "enabled": false }`. Run `/reload` after editing the file.

```json
{
  "defaultProfile": "lead",
  "lead": {
    "scope": "main",
    "description": "Plan and implement changes; delegate an independent review",
    "model": "anthropic/claude-sonnet-4-6",
    "thinkingLevel": "medium",
    "systemPrompt": "You are a coding agent. Make focused, tested changes.",
    "tools": ["read", "grep", "find", "ls", "edit", "write", "bash"],
    "subagents": ["reviewer"]
  },
  "reviewer": {
    "scope": "subagent",
    "description": "Review changes without editing files",
    "thinkingLevel": "low",
    "systemPrompt": "Review the requested changes. Report concrete findings with file and line references.",
    "skills": [],
    "tools": ["read", "grep", "find", "ls"]
  },
  "experimental": {
    "enabled": false,
    "systemPrompt": "Try a different review workflow."
  }
}
```

Replace the sample model with an exact `provider/model-id` from your Pi setup. Profile names use lowercase letters, digits, hyphens, or underscores and start with a letter or digit. `off` is reserved.

Set the optional top-level `defaultProfile` to start fresh sessions (including `/new`) with that profile. An explicit `--agent-profile` takes priority at launch, and a resumed session keeps its saved selection, including `off`. In a trusted project, use `"defaultProfile": "off"` to override the user default. A missing, disabled, or subagent-only default produces a warning and starts without a profile.

| Field | Behavior when set |
| --- | --- |
| `enabled` | Defaults to `true`. Set `false` to hide the profile from the picker, cycling, and autocomplete and prevent selecting or delegating to it. A saved selection of a now-disabled profile is cleared on resume or `/reload`. |
| `scope` | `"both"` (default) allows either role. `"main"` allows main-session selection but not delegation to this profile, even if another profile lists it. `"subagent"` allows delegation when listed in the parent's `subagents`, but hides the profile from the picker, cycling, and autocomplete and rejects main-session selection. |
| `description` | Describes the profile in `/agent` autocomplete. |
| `model` | Selects the exact model. Missing models or credentials prevent activation. |
| `thinkingLevel` | `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`, subject to the model's capabilities. |
| `systemPrompt` | Replaces Pi's base system instructions. Pi still provides project context and tool declarations. |
| `skills` | Lists exact Pi skill names to advertise and allow via `/skill:name`. `[]` selects none. Pi may still list disabled skill commands in autocomplete. |
| `tools` | Lists exact registered tool names. `[]` selects no regular tools. Pi's own tool exclusions still apply. |
| `subagents` | Lists leaf profiles this agent may launch with `delegate_agent`. Omit it or use `[]` to disable delegation. The extension enables `delegate_agent` separately from `tools` when at least one child is registered. |

In the main session, omitted model, thinking level, and tools use the settings captured before the first profile was selected. Omitted prompt or skills use the normal Pi configuration. A child inherits the parent's current model or thinking level when omitted, and otherwise uses pi-subagents' defaults for omitted settings.

## Switch agents

- **Shift+Tab** cycles through profiles in config order. It takes over Pi's default thinking-level shortcut while profiles are available.
- **Ctrl+.** opens the picker on terminals that report this key combination. **`/agent`** opens the same picker.
- **`/agent lead`** selects a main-session profile directly. **`/agent off`** clears it and restores the captured settings.
- **`pi --agent-profile lead`** selects a profile at startup. **`pi --agent-profile off`** starts without one.

Switching takes effect between runs, keeps the current conversation, and updates the `agent: <name>` footer status. Saved sessions remember the selection on their current branch.

## Delegate work

With `lead` active, ask Pi to “delegate an independent review to reviewer.” `delegate_agent` checks the active profile’s allowlist, then calls pi-subagents’ structured foreground API. The child gets a fresh conversation in the same working directory, with the supplied task instead of the parent transcript. It runs in the same Pi process, with a five-minute timeout. Foreground children do not automatically load the parent's extensions.

This integration supports **leaf children only**. A profile with a nonempty `subagents` list can delegate from the main session, but cannot itself be launched by `delegate_agent`. The public runtime-registration API does not expose the native `allowedAgents` field needed to carry that profile's restrictions into a nested run. The extension reports this limitation rather than dropping the restrictions or falling back to a subprocess.

The allowlist applies to `delegate_agent`, not to pi-subagents' own tools or other extensions. Profiles are not a sandbox: filesystem access is shared, and changing profiles does not erase previously loaded skills or other conversation context.

## Test

Run `npm test` with Pi on `PATH`. The integration tests use a mock provider and do not require credentials or network access. The delegation tests use the installed pi-subagents package and skip if it is absent. Set `PI_SUBAGENTS_EXTENSION` to its absolute extension entry point if installed outside Pi's default npm directory.
