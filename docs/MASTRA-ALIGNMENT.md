# OpenCode Factory roadmap: operator attention and recovery

**Plan: 2026-12-22 · Beads epic `of-l0b` · Git baseline `c594bda`**

Start with **`of-l0b.1`**. An operator should be able to tell why an issue stopped, inspect the right attempt and choose a safe next step without searching recent logs. The earlier CLI prototype is not part of this plan commit. Check the working tree before implementing the first task so that work is not lost or duplicated.

## What to adopt from Mastra

At Mastra revision `85bcceb3430`, `client-sdks/react/src/hooks/factory/use-attention-reasons.ts` checks the attempt and failure code before attaching a reason to a failed phase. Adopt that safeguard, not the Mastra runtime. In Factory, use the Beads phase, its entry time and the matching run. If evidence is ambiguous, show an unknown reason rather than a previous attempt's error.

Keep the decision in host-free `src/core/`. OpenCode owns sessions and permissions. Beads owns issue state. Only committed `factory.json` settings may change execution policy. Displaying a suggestion must never approve, retry or interrupt work.

## Implementation order

The table records the dependency graph for readers without the local Beads database. Each suffix belongs to `of-l0b`. **After** lists direct prerequisites, not every earlier wave. Beads holds live status, `Files:` claims and detailed checks.

| Wave | Task | After | Deliverable and acceptance check |
|---|---|---|---|
| 1 | `.1` P1 | — | Derive reason, evidence reference and next action once for `factory status`. Re-entering a phase clears stale failures. Tampering requires inspection, not a retry count. |
| 2 | `.2` P1 | .1 | Add optional board API data. Match CLI reasons without exposing local paths, raw logs or credentials. Existing clients still work. |
| 2 | `.5` P1 | .1 | Resolve per-phase attempt and timeout limits consistently in manual runs, daemon, Auto and status. Missing overrides preserve defaults. Invalid limits fail validation. |
| 3 | `.3` P1 | .2 | Show actionable waits in Console Now. Preserve permission and epic priorities, avoid duplicates and remove resolved items. Test against an older server. |
| 3 | `.6` P2 | .5 | Explain waits and refusals in issue history with the effective rule and evidence reference. Old histories remain readable. Reads create no events. |
| 4 | `.4` P1 | .3 | Inspect the authorized OpenCode session from Runs. Test denied access and an unavailable host. Permission replies and interrupts remain separate work. |
| 4 | `.7` P2 | .2, .6 | Distinguish backoff, timeouts, interruptions, exhausted retries and integrity holds. Check that advice disappears after recovery. |
| 4 | `.9` P3 | .6 | Decide whether to pilot one external intake source. Test duplicate, malformed and hostile examples offline. No live integration. |
| 5 | `.8` P2 | .7 | Report wait times and recovery by reason in stats and Insights. Verify totals by hand and separate unresolved waits from missing data. |

Waves indicate readiness, not permission to edit shared files concurrently. Serialize `.4` and `.7` where they share API tests, and `.4` and `.8` where they share Console files. Refresh claims before dispatch, including generated output and shared documentation.

## Verification and rollout

1. Check `bd --sandbox ready --json` and inspect the selected child before claiming it. Recheck the graph with `bd --sandbox swarm validate of-l0b` after dependency changes.
2. Use one fixture across CLI, API and Console: exhaust retries, inspect the matching evidence, recover, then re-enter the phase. Confirm that no stale action remains. Repeat with an active run, a pending approval and an Auto-managed child. None should offer a manual retry.
3. Run each child's focused checks and the [project definition of done](PROJECT-PROFILE.md#definition-of-done). Console work also needs `npm run console:check` and browser verification. Host changes need a real OpenCode smoke test.
4. Roll out read-only views before enabling policy overrides. If an override causes unexpected waits, revert it in committed configuration. Keep historical decisions readable. Do not enable external intake without a separate decision.
