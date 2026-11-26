---
name: diagnosing-bugs
description: Diagnose a bug or performance regression using a repeatable check of the reported symptom and evidence that distinguishes possible causes.
---

# Diagnose a bug

1. Write down expected behavior, observed behavior, and the conditions where they differ. Build the quickest practical feedback loop that fails on the *reported symptom*: a focused test, a local command with a fixture, or a repeatable measurement. Run it and record the relevant output. Redact secrets and omit unrelated sensitive data. If you cannot reproduce or measure the problem, report what you tried and ask for the smallest missing piece of evidence. Do not present a guess as the cause.
2. Remove inputs or steps one at a time, rechecking that the reduced case still fails. For intermittent issues, track how often the exact symptom appears under repeatable conditions. For performance, measure a comparable baseline rather than relying on impressions.
3. Identify plausible causes and state what you would observe if each were true. Test one hypothesis at a time with the least invasive probe. Check the surrounding code and recent changes as needed. Prefer targeted evidence; remove any temporary diagnostics introduced for this task.
4. Report the repro, cause or leading hypothesis, supporting evidence, and remaining uncertainty. Do not change product code unless the user requested a fix. If asked to fix it, add a regression check at the right seam when feasible, make the smallest fix, and rerun both the original repro and relevant regression checks.

Adapted from [Matt Pocock's diagnosing-bugs](https://github.com/mattpocock/skills/blob/6f7f7831a625f040a8e06a0e7954826b87ce775a/skills/engineering/diagnosing-bugs/SKILL.md) (MIT).
