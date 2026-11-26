---
name: implementation-plan
description: Write a concise, actionable implementation plan in one timestamped Markdown file without making the proposed changes.
---

# Implementation plan

1. Restate the goal and inspect the relevant code, tests, and project instructions. Locate the entry points and existing patterns that matter. Ask only about decisions that would change the approach; label a reasonable assumption when it is cheap to revise.
2. Choose one practical approach. Break larger changes into small, independently checkable slices, each completing a useful bit of behavior. Sequence prerequisites first. Do not force a large planning template onto a small change.
3. Write a short plan. Include just enough detail for another agent to start without repeating your investigation:
   - **Approach:** What will change, and why this approach fits the codebase.
   - **Steps:** In order, with key files or interfaces where helpful.
   - **Verification:** The checks that exercise the intended behavior and the important regressions.
   - **Open questions:** Only decisions that could materially change the plan. Omit if none.
4. Call `save_agent_plan` once with a short topic slug and the complete Markdown. It assigns a UTC timestamp and returns a path. Reply with the saved path, not the plan body. If saving fails, report the error rather than claiming a file exists or falling back to editing files.

Do not implement the plan, modify source, open tickets, or start a delivery workflow. One file is the entire deliverable.

Inspired by [Superpowers writing-plans](https://github.com/obra/superpowers/tree/main/skills/writing-plans) and [Matt Pocock's to-tickets](https://github.com/mattpocock/skills/tree/main/skills/engineering/to-tickets).
