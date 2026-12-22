# OpenCode Factory roadmap: operator attention and recovery

**Plan refreshed 2026-12-22 · Beads epic `of-l0b` · HEAD `e44a6af` plus local changes**

Start with **`of-l0b.1`**. The working tree already has `printBoard` guidance and a daemon test for exhausted retries and tampering. Move that decision into core rather than building a second classifier. Before starting isolated worktrees, check which changes have landed on the base branch. The CLI prototype, shadow runner, delivery rehearsal and reviewer benchmark were uncommitted at this snapshot. Do not assume a clean checkout contains them.

## Primary review and advisory evidence

The local `src/core/runner.ts` can run an advisory review before the primary review for automated epic children using native OpenCode and `bwrap`. `src/core/runner-shadow.ts` writes a separate `.shadow.log` and can mention its path in the primary log. Use the primary run record, not text scraped from either log, to determine status and session identity. While only the advisory session exists, show no primary session link.

An unavailable, skipped or timed-out advisory review must not consume a primary attempt, create a hold, authorize a move or count as a recovery. A real primary failure must still surface. Keep reviewer comparisons in the [offline benchmark](../bench/README.md#evaluate-reviewers-offline), separate from operational wait metrics.

## What to adopt from Mastra

At Mastra revision `85bcceb3430`, `client-sdks/react/src/hooks/factory/use-attention-reasons.ts` checks the attempt and failure code before attaching a reason to a failed phase. Adopt that safeguard, not the Mastra runtime. In Factory, use the Beads phase, its entry time and the matching run. If evidence is ambiguous, show an unknown reason rather than a previous attempt's error.

Keep the decision in host-free `src/core/`. OpenCode owns sessions and permissions. Beads owns issue state. Only committed `factory.json` settings may change execution policy. Displaying a suggestion must never approve, retry or interrupt work.

## Implementation order

The table records the dependency graph for readers without the local Beads database. Each suffix belongs to `of-l0b`. **After** lists direct prerequisites, not every earlier wave. Beads holds live status, `Files:` claims and detailed checks.

| Wave | Task | After | Deliverable and acceptance check |
|---|---|---|---|
| 1 | `.1` P1 | — | Extract the CLI decision and match the primary run to the current phase entry. Clear stale retry advice on re-entry, but retain unresolved integrity holds across phases. |
| 2 | `.2` P1 | .1 | Add optional board API data. Match CLI reasons without exposing local paths, raw logs or credentials. Existing clients still work. |
| 2 | `.5` P1 | .1 | Resolve phase limits consistently in manual runs, daemon, Auto and status. Reject invalid limits. Preserve defaults and the advisory cap of `min(effective review timeout, 120 seconds)` without shortening the primary timeout. |
| 3 | `.3` P1 | .2 | Show actionable waits in Console Now. Preserve permission and epic priorities, avoid duplicates and remove resolved items. Test against an older server. |
| 3 | `.6` P2 | .5 | Explain waits and refusals with the effective rule and evidence reference. Distinguish proof qualification, review rework and human approval. Old histories remain readable. Reads create no events. |
| 4 | `.4` P1 | .3 | Inspect the authorized OpenCode session from Runs. Test denied access and an unavailable host. Permission replies and interrupts remain separate work. |
| 4 | `.7` P2 | .2, .6 | Distinguish backoff, timeouts, interruptions, exhausted retries and integrity holds. Check that advice disappears after recovery. |
| 4 | `.9` P3 | .6 | [GitHub Issues assessment](research/external-intake.md): offline preview only. Keep manual Beads filing; no live import. The replay shows that the current injection warning does not stop triage. |
| 5 | `.8` P2 | .7 | Report wait times and recovery by reason in stats and Insights. Verify totals by hand and separate unresolved waits from missing data. |

Waves indicate readiness, not permission to edit shared files concurrently. Serialize `.4` and `.7` where they share API tests, and `.4` and `.8` where they share Console files. Refresh claims before dispatch, including generated output and shared documentation.

## Verification and rollout

1. Check `bd --sandbox ready --json` and inspect the selected child before claiming it. Factory alone dispatches work. Write a failing behavior check first where practical. Map any explicitly supplied local OpenSpec scenarios to checks; none is required for this epic.
2. Use one fixture across CLI, API and Console: exhaust retries, inspect the matching evidence, recover, then re-enter the phase. Confirm that no stale action remains. Repeat with an active run, a pending approval and an Auto-managed child. None should offer a manual retry.
3. For each child use `npm run check:fast -- scripts/factory-daemon.test.mjs` with the relevant test files. Run the full [project definition of done](PROJECT-PROFILE.md#definition-of-done) once at integration, not per child. Console work also needs `npm run console:check` and browser verification. Host changes need a real OpenCode smoke test.
4. When the local fixtures are on the implementation branch, run `scripts/factory-shadow.test.mjs` for session isolation and the cart delivery rehearsal in `scripts/factory-e2e.test.mjs` for partial fix, review rework and approval. Report unavailable fixtures as unverified. A simulated review is not proof of live sandbox isolation.
5. Roll out read-only views before enabling policy overrides. If an override causes unexpected waits, revert it in committed configuration. Keep historical decisions readable. Do not enable external intake without a separate decision.
