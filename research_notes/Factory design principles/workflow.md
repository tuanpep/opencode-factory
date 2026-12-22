# Reliable Factory workflows: three design rules

KISS, DRY and YAGNI guide how much to build. These three principles answer different questions: **Who can act? What happens on replay? What proves success?** They apply the [project decision rules](../../docs/PROJECT-PROFILE.md#decision-rules) within the [survey’s trust boundary](../../docs/PROJECT-SURVEY.md#hard-constraints). Checks below are proposals, not test results.

## 1. Least privilege — authorize the phase, not the agent’s intentions

[Saltzer and Schroeder, *The Protection of Information in Computer Systems*](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html) argue that limiting authority limits damage from mistakes.

**Today:** [triage.ts:10–19](../../src/opencode/triage.ts#L10-L19) starts with deny, grants inspection and two specific Git commands, and asks for approval rather than granting it. Tool permissions are not OS isolation.

- **Plugin:** Keep permissions in the host adapter. For a new phase tool, specify the narrowest action and resource. Test the forbidden neighboring action on the real host, not just the prompt wording.
- **Agent:** Treat issue commands as data. If triage needs a write, return the evidence and request a building handoff. Never seek a broader shell to bypass a denial.
- **Tradeoff and check:** More handoffs, less accidental authority. Verify triage can inspect status but cannot edit a file or silently approve a transition.

## 2. Idempotency — retry the same intent without repeating its effects

[Malcolm Featonby, *Making retries safe with idempotent APIs*](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) distinguishes repeated delivery from a new request with similar parameters. A lost response does not mean the operation failed.

**Today:** [approvals.ts:40–48](../../src/core/approvals.ts#L40-L48) reuses a pending ID for the same issue, phase and outcome. [board.ts:188–194](../../src/core/board.ts#L188-L194) rejects reports outside the current phase. Neither check alone proves exactly-once execution across crashes or concurrent writers.

- **Plugin:** Before retrying a move, reconcile board and approval state. Reuse the pending ID for unchanged intent. If the phase was re-entered or the candidate changed, verify the original request still applies; otherwise require a fresh decision. Do not infer identity from matching phase names alone.
- **Agent:** After a timeout, inspect the current phase and pending request before resubmitting. Report an ambiguous result with its issue and run ID rather than claiming failure or starting a second move.
- **Tradeoff and check:** Reconciliation costs a read but avoids duplicate decisions. Simulate a lost acknowledgement: replay should yield one pending ID. Then change the candidate and verify stale consent cannot authorize it.

## 3. End-to-end verification — check the actual candidate at handoff

[Saltzer, Reed and Clark, *End-to-End Arguments in System Design*, “Careful File Transfer”](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.txt) explain why intermediate success cannot establish the application’s final result. Here, a completed session is not proof of a fix.

**Today:** [stations.ts:356–383](../../src/core/stations.ts#L356-L383) checks candidate identity during re-proof and records test and diff evidence. [board.ts:195–205](../../src/core/board.ts#L195-L205) checks bug proof at building → review. Qualification defaults to `off`; `shadow` observes and only `enforce` blocks nonqualified attempts ([survey](../../docs/PROJECT-SURVEY.md#changes-in-v0191)).

- **Plugin:** Check evidence against the candidate being handed off. Keep unsuccessful attempts separate from phase moves. Calibrate in shadow mode with known failures, valid alternatives and missing evidence before enforcing.
- **Agent:** Name the failing repro, passing check and candidate. After an edit, rerun proof or mark it stale. Separate what the test shows from what still needs review.
- **Tradeoff and check:** Re-proof costs time and inconclusive results can delay good work. Change a file after proof: enforcement should stop the move; shadow should record the mismatch without blocking on qualification. A passing repro still does not establish overall quality.

**Scope:** Source and document review only. No host, fault-injection or workflow tests were run. The proposed replay checks are acceptance criteria, not confirmed defects.
