---
name: review-diff
description: Review a Git diff against intended behavior and project conventions, and report actionable findings without changing files.
---

# Review a diff

1. Identify what to compare. Use the base or diff the user names. For a worktree review, check both staged and unstaged changes, and inspect relevant untracked files separately. If multiple targets are plausible, state your assumption or ask. Read the request or spec if available; otherwise note that you could not verify spec compliance.
2. Read the change and enough surrounding code, callers, and tests to check its effects. Look separately for behavior the change fails to deliver and regressions it introduces. Follow repo conventions. Prefer concrete, reachable problems over style preferences or speculative issues. Do not run commands that update the worktree or Git state.
3. Put findings first, ordered by impact. For each, give severity, a file and line, the triggering scenario, and the consequence. Suggest the smallest direction for a fix if helpful, but don't make the change. If nothing warrants a finding, say so and briefly mention any verification limits.

Do not commit, post comments, fix findings, or require an issue tracker or other reviewers.
