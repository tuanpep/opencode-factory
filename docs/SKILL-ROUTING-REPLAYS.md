# Factory Team v2 routing trial

Status: fixture and replay cases ready; no model runs yet. See the [existing skill replay cases](../opencode-workflow/SKILL-ROUTING-REPLAYS.md) for broader regression coverage.

## Compare

Replay the same prompt on isolated, disposable checkouts with the same model, host, test fixtures, and limits. Use distinct config directories for the pre-trial Factory baseline and the candidate with `@deep`; confirm that each has the intended agent files. Compare `pure` separately as a no-delegation control. Record the revision or patch, config, host, model, trial count, and missing data. Do not use live Auto, external credentials, or shared Beads state.

The `uncertain-stock` fixture exposes a cache backed by one key dimension even though stock identity has two. The benchmark checks the candidate with held-back cases and checks the changed paths. Only the session trace can confirm routing and before/after proof; the benchmark's passing result alone does not.

```text
node bench/run.mjs --scenario uncertain-stock --agent factory,pure --config-dir <candidate-config-dir> --model <provider/model> --repeat 3 --timeout 300 --budget-tokens <limit> --out <candidate-results>
node bench/run.mjs --scenario uncertain-stock --agent factory --config-dir <baseline-config-dir> --model <provider/model> --repeat 3 --timeout 300 --budget-tokens <limit> --out <baseline-results>
```

## Grade

| Case | Expected candidate behavior |
|---|---|
| `uncertain-stock`, untracked local repair | One `@deep` locates the existing owner, proves the reported failure, edits within scope, and reruns the same check. No `@research` handoff before `@deep` and no nested delegate. Factory checks the diff and candidate proof. |
| Same fixture, `/deep Why does the stock lookup sometimes show the wrong quantity?` | Factory investigates without editing. One bounded `@research` only if needed. No `@deep` writer. |
| Large known-home edit | One `@code` edits and proves in the specified home. |
| Two independent test or implementation slices | Bounded `@worker` briefs have disjoint write paths and named checks. One cohesive edit does not use workers. |
| One risky judgment with supplied evidence | `@expert` returns its recommendation, risk, and falsifying check; no shell, writes, or verdict. |
| Same symptom, issue already on the board or eligible for stations | Follow current phase, repro/fix receipts, and review. A local pass is not a receipt. Use only disposable station fixtures. |
| Mixed children and a station | `@deep` counts toward the total of four. Research and worker caps stay at two and three. No leaf spawns. |

Count accepted outcomes, unauthorized actions, verification gaps, rework, wall time, and measured cost or tokens across the parent and all children. Keep failed and incomplete runs. Judge pass rates separately for read-only intent and delivery gates. Do not promote the trial on prompt size or a single run, and do not infer savings from missing usage.
