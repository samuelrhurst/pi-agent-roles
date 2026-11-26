---
name: implement-and-verify
description: Implement a requested change in the existing codebase and verify it with fresh evidence before claiming success.
---

# Implement and verify

1. Identify the intended behavior, what must stay unchanged, and which checks would prove the change. Inspect the affected code, nearby tests, and repo instructions before editing. Preserve unrelated changes already in the worktree.
2. Make the smallest coherent change that meets the request. Follow existing interfaces and patterns unless the request requires changing them. When a bug or new behavior has a useful test seam, make a focused test fail for the right reason before implementing the fix. Avoid adding a test framework or unrelated refactors just to follow a process.
3. Run the focused check first, then the broader tests, build, or lint checks relevant to the affected code. Inspect the actual output and exit status. Review the diff for unrelated changes and compare the result against the original request. A passing lint check is not proof the behavior works.
4. Report what changed, the actual checks and results, and anything that failed or wasn't verified. If a check is blocked, name the blocker; don't claim it passed.

Do not commit, push, or open a PR unless asked. Do not switch profiles or require a review handoff.

Verification checklist inspired by [Superpowers verification-before-completion](https://github.com/obra/superpowers/tree/main/skills/verification-before-completion).
