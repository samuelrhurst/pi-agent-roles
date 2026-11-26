---
name: compose-commits
description: Group staged, unstaged, and untracked work by intent and propose or create local Conventional Commits without rewriting existing work.
---

# Compose commits

1. Inspect `git status --short`, the staged and unstaged diffs separately, relevant untracked files, and recent commit subjects. Check the repo's contribution or commit rules. Don't stage generated files, secrets, or changes outside the request. Treat existing staged changes as intentional; ask before regrouping them or including unrelated work.
2. Group changes by intent. Keep behavior with the tests and docs that verify or explain it. Separate unrelated fixes, features, and refactors. Order prerequisites first and aim for a coherent diff at each step. When one file contains unrelated changes, plan a hunk-level split; if it cannot be staged precisely without disturbing user work, ask rather than picking the whole file.
3. Show the groups in order, with files or hunks and proposed subjects. Unless the repo says otherwise, use `type(scope): imperative summary`; omit the scope if it adds no information. Choose the type by intent (`feat`, `fix`, `refactor`, `test`, `docs`, `build`, `ci`, or `chore`). Add a body when the reason is not obvious, and mark breaking changes when applicable.
4. Create commits only if the user asked you to commit or approved the proposed split. Before each commit, stage only its approved paths or hunks, then inspect the staged diff and verify it matches exactly. Never use `git add -A` indiscriminately. If a hook fails or rewrites files, stop and report what changed. Do not bypass hooks or repair source files in this profile.
5. Report each created commit's hash and subject, and list anything left uncommitted.

Do not edit source files, push, amend, reset unrelated staging, or open a PR.
