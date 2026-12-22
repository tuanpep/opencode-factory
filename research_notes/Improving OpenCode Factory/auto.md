# Factory Auto: finish reliably before adding parallelism

Static review of **4893a65** only. Line references below are to that commit; source paths are relative to `src/core/`. No working-tree changes inspected, tests run, or timings collected. The failure windows are inferred from control flow, not reproduced incidents. Experiments below are proposals. Excludes the concurrent work on failed-base shipping, approval races, session limits and wording.

**First fix the gap between “PR merged” and “epic closed.” Then protect worktree ownership and measure how often builds take the last slot ahead of integration.** A faster merge train cannot repair lost bookkeeping, and on a two-slot machine may just displace builds.

The baseline already includes parallel worktrees, claims, global slots, retry backoff, orphan recording, a serial checked merge with compare-and-swap (CAS), base sync and bounded fix children (`docs/PROJECT-SURVEY.md:56–62,118,169`). Host automation and worktree integration are already planned (`docs/PROJECT-PROFILE.md:39,75–76`). The opportunities below concern what those mechanisms should guarantee, not adding them again.

## 1. Recover side effects, not just runs — highest priority

**Small: make closing the epic independently retryable.** `auto/ship-watch.ts:58–71` saves `merged` before trying to close Beads. A busy Beads call only logs an error. The close is gated on `!wasDone`, and `ship.ts:162` plus `auto/ship-watch.ts:473–475,486–492` treat merged as terminal. A restart after the save can therefore leave an open epic with no pending shipping work. Child closure already has a repair pass (`auto/schedule.ts:229–246`).

- Persist `closePending` with the first merged observation. Before terminal short-circuits, check Beads and close only if still open; clear the marker after confirmation. Never re-push, rebuild, or close on a merely closed PR. Once confirmed, respect subsequent human reopens. Report older merged/open pairs rather than silently closing them.
- **Experiment:** interrupt after saving merged, after Beads accepts close but before acknowledgement, and after confirmation. Resume twice. Require one effective close, no repeat remote writes and no action on a later intentional reopen. Cost: one small state transition and a read on recovery, not perpetual polling of completed epics.

**Medium: journal two non-atomic boundaries.** [Temporal’s activity guidance](https://github.com/temporalio/documentation/blob/main/docs/best-practices/error-handling.mdx) describes why completion can be lost after an effect succeeds; [its idempotency examples](https://github.com/temporalio/documentation/blob/main/docs/guides/durable-gaming-sessions.mdx) use stable identifiers and state checks. Borrow that design, not a new orchestration service.

| Boundary at 4893a65 | Recovery rule | Fault experiment |
|---|---|---|
| `auto/merge-queue.ts:131–155` moves the epic ref **before** saving released hard-guard blobs. The ancestor shortcut at `:35–41` can finish a replay without rebuilding that evidence. | Before CAS, persist the checked candidate, old tip, child head and exact already-authorized blob evidence. Under exclusive ownership, finalize only an exact candidate match. Old tip: revalidate; unexpected tip or missing proof: hold. Never infer authorization from ancestry. | Kill immediately before/after CAS for a released guarded edit and deletion. Require identical release records to an uninterrupted run, no double landing and no waiver for a different blob. |
| `auto/ship-watch.ts:119–124,340–351,447–462` creates a fix issue before recording its ID and round. | Persist a unique operation ID bound to epic, pushed head, fix kind, round and input IDs. Correlate the created issue with that intent on retry. Validate parent, creator and inputs; never trust an issue-text marker alone. If the backend cannot establish uniqueness after an ambiguous response, hold rather than blindly create. | Simulate a successful create with a lost response for both checks and review. Require one child and one round charged, or an explicit ambiguous-result hold. |

Cost: extra durable writes and a recovery path per effect. Serialize writers first: `auto.ts:268–281` unlocks **before** finished-state save and shipping. Use a short ownership check covering transition and ship claims, not a lock held throughout remote polling. Avoid promising exactly-once execution across Git, Beads and remote state.

## 2. Verify worktree identity before reuse or destruction — small/medium

`auto/schedule.ts:170–185` accepts an existing `.git` entry; `worktree.ts:51–62` reuses an existing branch and falls back to recursive removal if forced worktree removal fails. `worktree.ts:91–102` force-checks out an existing integration path and retains ignored artifacts. A path alone is weak evidence of ownership, especially after a move, manual repair or cancellation (`auto/schedule.ts:265–271`).

- Match canonical path, registered worktree, common repository, intended branch (detached for integration) and recorded owner before use, reset or removal. Refuse redirected paths and unexpected branch changes. Preserve a legitimate in-progress conflict. On mismatch or failed removal, retain the directory **and branch**, record cleanup debt and retry only after revalidation. Inspect unexpected edits before cancellation cleanup. Do not put cleanup retries on the critical shipping path.
- **Experiment:** substitute another checkout, switch branches, lock removal, and cancel with uncommitted edits. Require zero foreign changes or lost edits. Count retained bytes, cleanup age and identity-check latency. Separately run an A→B→A dependency change with a seeded ignored build artifact against fresh and reused integration directories. If outcomes differ, isolate generated outputs by dependency/toolchain fingerprint; keep setup and all checks. Cost: more filesystem probes and disk use versus silent contamination or loss.

## 3. Make admission fair before increasing concurrency — medium

Existing children start phases at `auto/schedule.ts:311–326`; only **new** ready children pass the priority sort and active claim/exclusivity tests at `:340–371`. Thus a retry or resumed phase can overlap a sibling admitted while it waited. Integration is attempted last (`:374–385`), needs the same machine slot (`auto/merge-queue.ts:67–75`) and loses its queue entry even on `waits`. This is a risk of delay under load, not proof of starvation.

- Separate candidate discovery from dispatch. Apply one active-claim predicate to new and resumed work, re-evaluated after each admission. Recheck current blockers after claiming and before first launch (`auto/schedule.ts:107–149`); defer a newly blocked issue without consuming a run attempt. Do not hold claims for the entire lifetime of a paused child.
- Preserve the first merge-ready timestamp across slot misses. After one missed turn, offer the next available slot to eligible integration before new builds, then alternate under contention. Let builds use all capacity when no merge is runnable. This is local fairness, not a machine-wide guarantee across epics.
- **Experiment:** replay identical wide and dependency-chain workloads with 1, 2 and 4 slots, two epics, one delayed overlapping retry and one exclusive child. Compare current order, aged integration and a permanently reserved slot. Measure p95 review-ready→check-start, runnable build wait, time to first dependent start, makespan, idle slot-seconds and overlap violations. Adopt aging only with zero invalid overlap and lower queue delay without material build starvation. A permanent reservation wastes capacity on narrow waves.

## 4. Only then try a two-entry integration train — high cost, conditional

[GitHub’s merge queue rules](https://github.com/github/docs/blob/main/content/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets.md) distinguish concurrent check dispatch from merge group size. [GitLab’s train workflow](https://docs.gitlab.com/ci/pipelines/merge_trains/#merge-train-workflow) tests cumulative prefixes and invalidates downstream results after an earlier failure. Factory’s queue is **inside one epic**, not the hosting provider’s PR queue. Its current serial path already checks the combined result (`auto/merge-queue.ts:89–147`).

Only if queue traces show two waiting candidates and spare capacity, test `tip+A` and `exact candidate A+B` in separate detached directories. Charge both slots, run every configured gate, publish serially by CAS and recheck heads, release evidence and policy before promotion. If A fails or moves, discard B’s result without charging B a merge attempt. Never promote B tested against the old tip alone. Disable speculation for shared mutable setup or non-isolated checks.

**Experiment:** first estimate overlap from timestamps without running duplicate checks. Then compare depth 1 vs 2 with 0%, 10% and 30% injected predecessor failures. Track invalidated check-minutes, peak disk, slot contention and p95 epic completion. Suggested go/no-go: ≥15% lower p95 completion for ≤10% extra check-minutes, zero stale promotions. Otherwise keep serial. With two equal checks of duration T, ideal savings are at most T per pair before setup and contention; one invalidation can waste a full check.

## 5. Make unattended wake-ups explicit and bounded — medium

`auto.ts:225–266` consumes stop files and exits on waiting; `auto/ship-watch.ts:98–126` watches only `auto-merge` until a per-call deadline. `docs/PROJECT-SURVEY.md:242,257` notes fake-host coverage and no automatic restart. A periodic blind resume would risk undoing a stop or renewing the watch budget forever.

Persist **desired state** separately from observed progress: operator-paused, human-required, retry-due, remote-observation-due, close-pending, complete. Persist an absolute watch deadline and next wake time. A host or daemon wake should claim a single due operation, re-read state, and observe the PR before any write. For manual-merge PRs make observation opt-in and read-only apart from confirmed closure reconciliation. Neither expiry nor a wake grants authority to merge, release a hold or spend another fix round. Prefer one explicit reason and next action over repeated unchanged events.

**Experiment:** simulate reboot, duplicate wake, prolonged offline interval, stop during wait, late manual merge and an expired deadline. Require no work after stop, no duplicate fix, bounded calls per idle hour and closure within one wake interval after a confirmed merge. Validate later on an isolated real host before enabling by default. Cost: scheduling state and remote reads; implement after idempotent transitions, not before.
