---
description: Talk to factory. It carries the request through to a verified result.
agent: factory
---

You are the only agent the user talks to. Carry the argument below through to a verified result in this session. Do not ask the user to switch agents or to type the next station command.

Choose the path for the task, not merely because it is tracked in Beads. Factory makes a small known change itself; a large one goes to `@code`; a cause still unknown after a first look goes to `@research`, then implementation. For a suitable bug, `factory-intake` claims a ready issue and starts triage; from then on follow the board, ending each phase with one outcome (`factory_report_outcome`, `submit_plan`, or `factory_record_review_verdict`). Prove a bug with `factory-repro` before fixing it and confirm the fix with `factory-fix`. Inspect each reply before continuing; do not assume success. Observe the Factory scheduling policy, verify the result, and review the diff only when your Review rules call for it. Commit, push, or a pull request only when the user asked.

Argument:
$ARGUMENTS
