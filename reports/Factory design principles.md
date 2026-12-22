# Design principles for opencode-factory

**Keep the safe path simple. Share decisions, not every similar sequence of steps.** For this plugin, a shorter implementation is worse if it grants broader access, repeats a board move, or accepts proof for the wrong change. Use the priorities below to settle tradeoffs in the existing review pass. No new station, scoring system, or gate is proposed.

## 1. Protect authority and evidence first

**Existing rules:** The [project profile](../docs/PROJECT-PROFILE.md#decision-rules) requires phase-specific permissions, human approval unless explicitly delegated for epic children, and evidence for fixes. Agents cannot approve their own work. Configuration comes from committed `factory.json`; issue text is data, never a command.

| Principle | What Factory does today | Proposed check when changing this path |
|---|---|---|
| [Least privilege](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html) | [Triage permissions](../src/opencode/triage.ts#L10-L19) start with deny, allow specific inspection commands, and ask for approval. | On the real host, verify that triage can inspect Git status but cannot edit a file or silently approve a move. Hand writes to building rather than widening shell access. |
| [End-to-end verification](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.txt) | [Fix re-proof](../src/core/stations.ts#L356-L383) checks candidate identity. The [board](../src/core/board.ts#L188-L205) checks bug proof at the building → review handoff. | Change a file after proof. Verify the old result cannot establish that the new candidate is fixed. Rerun the repro and passing check, or mark proof stale. Session completion alone proves neither. |

Keep required bug proof distinct from [optional outcome qualification](../docs/PROJECT-SURVEY.md#changes-in-v0191). Qualification defaults to `off`; `shadow` records judgments, and only `enforce` blocks on those judgments. Calibrate new checks against known failures, valid alternatives, and missing evidence before enforcing them.

## 2. Make retries safe before adding more automation

**[Idempotency](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) means repeating the same intent without repeating its effects.** A timeout can mean the response was lost after the write succeeded.

**Today:** [Approval requests](../src/core/approvals.ts#L40-L48) reuse a pending ID for the same issue, phase, and outcome. The [board](../src/core/board.ts#L188-L194) rejects reports outside the current phase. Neither check establishes exactly-once execution across crashes or concurrent writers.

**Proposed first test:** Simulate a lost acknowledgement. Read the board and pending approvals before retrying. Unchanged intent should produce one pending ID. Then change the candidate or re-enter the phase and verify that stale consent cannot authorize new work. If intent is unclear, report the issue and run ID rather than resubmitting. These are acceptance criteria, not confirmed defects.

## 3. Keep the implementation small

The [existing architecture](../docs/PROJECT-PROFILE.md#vision) favors OpenCode, keeps host details outside `src/core/`, and retains the command runner for compatibility. Apply these **proposed review heuristics** within those constraints:

- **KISS — keep it simple.** Optimize for the easiest safe behavior to explain, not the fewest lines. [Windows executable lookup](../src/core/runner.ts) handles native and npm layouts explicitly. Keep the [no-shell launch test](../scripts/factory-session-runner.test.mjs) rather than shortening the launcher by sending prompt text through a shell. See [Agile principles](https://agilemanifesto.org/principles.html) and [Hunt & Thomas, tip 72](https://pragprog.com/tips/).
- **DRY — don’t repeat knowledge.** Ask: *If only one caller changed, would the two answers contradict each other?* The [daemon](../src/core/daemon.ts#L130) and [epic scheduler](../src/core/auto/schedule.ts#L483) must agree on retry limits. Reuse [resolvePhaseLimit](../src/core/config.ts#L92-L94), not the entire scheduling loop. Test a phase override and an inherited default. See [Hunt & Thomas, tip 15](https://pragprog.com/tips/).
- **Avoid the wrong abstraction.** If callers legitimately differ, preserve the difference. In [sandbox.ts](../src/core/sandbox.ts#L143-L212), agent and check builders share sensitive-path defaults, but checks also isolate networking and discard checkout writes. Keep those restrictions visible rather than letting a mode flag grant agent privileges. See [Sandi Metz](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction).
- **YAGNI — you aren’t going to need it.** Name a current consumer before adding a switch, dependency, or runner abstraction. A session-only feature needs no speculative command-runner equivalent. Preserve compatibility and keep tests that make future changes cheaper. See [Martin Fowler](https://martinfowler.com/bliki/Yagni.html).

## Reusable agent checklist

- [ ] What current user behavior requires this change? What can I leave out?
- [ ] Which rule must callers share? Which permissions or responsibilities must stay separate?
- [ ] Can the phase perform the intended action but not the nearest forbidden one?
- [ ] After a timeout, what state proves whether the action already happened?
- [ ] Which candidate did I test? What failed before, passed after, or remains unverified?

In [review](../opencode-workflow/opencode/agent/review.md#L97-L105), cite the affected line, consequence, and proof. Distinguish a demonstrated failure from missing required evidence. Treat optional cleanup as a follow-up, not a blocker.

**Scope:** Synthesized the [simplicity](../research_notes/Factory%20design%20principles/simplicity.md) and [workflow](../research_notes/Factory%20design%20principles/workflow.md) notes and spot-checked repository examples at HEAD `e44a6af`. External references come from the notes. No runtime, platform, or fault-injection tests were run.
