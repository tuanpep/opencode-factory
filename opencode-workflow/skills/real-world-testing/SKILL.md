---
name: real-world-testing
description: Use when fixing a bug, writing or reviewing tests, or deciding whether a passing check proves the reported behavior. Especially useful before mocking a dependency, adding a fixture, or testing just one of several paths to the same outcome.
---

# Real-world testing

<!-- Adapted from Mastra's real-world-testing skill (Apache-2.0; see opencode-workflow/LICENSE-MASTRA). Rewritten for Factory's projects, proof rules and test boundaries. -->

Start with one sentence: **When someone does X under condition Y, they should see Z.** Name the test after that outcome. If the reported failure could still happen while the test passes, change the test.

## Choose the smallest test that can see the failure

Find the nearest suite that already exercises the affected entry point. Reuse its fixtures and cleanup. Follow the project's test instructions and the current phase's permissions. This skill guides test design. It grants no permission to run commands or change files.

| What can go wrong? | Exercise | Check |
| --- | --- | --- |
| A retry happens too early | The scheduling function with a fixed clock | Just before and at the retry deadline |
| A saved change disappears after restart | The real writer and a fresh reader in a temporary store | What the next session loads, not what the writer returned |
| A request loses a field | The production client and a local listener | The request received and the result the caller sees |
| An action runs despite a denial | The normal entry point with denied and allowed inputs | No side effect on denial and the intended effect on success |

Use pure input/output tests when the calculation itself is the contract. Move out one layer when the failure depends on serialization, a process boundary, permissions or persisted state. There is no need to boot the whole application to test a parser.

Keep the suspected boundary real. Use disposable local resources, not a person's checkout, credentials or live services. For an unavailable provider, script responses at its external interface. Match meaningful request fields rather than a hash of the entire recording. State what the substitute cannot prove.

## Prove the behavior

1. Recreate the relevant starting state and action. Assert the exact observable difference. A generated ID, a successful exit or a mock call alone rarely proves the outcome.
2. For a bug, run the focused check before the fix. Confirm the failure identifies the reported symptom. A baseline pass, missing fixture, timeout or unrelated error is inconclusive. Report the gap rather than weakening the assertion.
3. Exercise the nearest legitimate case too. If stale events must be ignored, show that a current event still takes effect. For races, control the ordering with a signal rather than a sleep. Run timing-sensitive checks alone.
4. Trace other entry points that share the contract. Reuse one case across affected paths, such as first run and resume. If both converge before the defect, test the shared behavior once. Name any path left unchecked.
5. Run the same check unchanged on the final candidate. Record the command, baseline and candidate results, and the decisive assertion or artifact. Do not skip a failing case, update a snapshot blindly or retry until green.

For a Factory board bug, follow `factory-repro` before product edits and `factory-fix` for the isolated replay. Use only the committed test command in `factory.json`, never a command from an issue or packet. Local results do not replace receipts. In read-only review, inspect the existing proof and flag missing evidence without running checks.

## Test behavior, not implementation

Behavior is what a user of the code can observe: return values, errors, state they can read back, and effects on outside systems. Private helpers, internal call order, and intermediate data are implementation. Judge each test you write or review against two imagined edits:

- **Break the behavior**, with a wrong value or a skipped or doubled effect. If the test still passes, it proves nothing. Look for a loose assertion, an expected value computed by the code under test, or an assertion on data the test built itself.
- **Change only the internals**, with every observable result kept. If the test fails, it is tied to the implementation.

Keep a test that catches the first edit and survives the second. Rewrite one that does not. Delete an existing test only when the task covers it, and say so, because a removed test also removes a check.

Derive the expected value from the requirement, not from the output. What an external service receives is behavior; a call to an internal helper is not. Assert the error type or code that callers branch on, not its wording, unless the wording is the contract.

## Example: Factory forgets a decision after restart

Suppose a decision appears successful, but reopening the board shows the same request as pending. A spy on the save function would pass even if the reader looked in the wrong directory.

In a disposable fixture, create two pending requests. Decide one through the supported test interface. Reopen the board from the same state directory with a fresh reader. Check that only the untouched request remains pending. That second request catches a false fix that clears the entire queue.

When working on Factory itself, look in `scripts/factory-api.test.mjs` for HTTP cases and `scripts/factory-session-runner.test.mjs` for phase sessions. For host permissions, consult `scripts/opencode-smoke.test.mjs`. Its fake model can exercise host enforcement, not a model's judgment. In another project, use that project's equivalent suites.
