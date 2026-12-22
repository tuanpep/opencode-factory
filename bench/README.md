# Real-world task benchmark

Measures where the time goes when OpenCode with this plugin does a real task. It runs your own OpenCode, config, MCP servers, and models, so each run spends tokens.

## Run

```bash
npm run bench:startup                       # offline: plugin setup cost and system text per agent, no model
npm run bench:board                         # offline: collectBoard with simulated slow bd show (parallelism)
node --test scripts/bench-analyze.test.mjs scripts/bench-budget.test.mjs  # offline: grader controls and compare
npm run bench -- --list                     # list the scenarios
npm run bench -- --scenario bug-cart        # one scenario with the factory agent
npm run bench -- --agent factory,code       # every scenario, factory against the direct code agent
npm run bench -- --repeat 3 --scenario typo-docs   # repeat to see variance
```

Options: `--scenario a,b`, `--agent a,b`, `--repeat n`, `--model provider/model`, `--timeout seconds` (default 1200), `--out dir`, `--keep` (keep the temp repo), `--config-dir dir` (run OpenCode with `OPENCODE_CONFIG_DIR=dir`; only honored in standalone mode, which the runner always uses). Set `OPENCODE_BIN` if `opencode` is not found.

Each run copies `scenarios/<name>/repo` to a fresh git repo and snapshots its Git refs. After `opencode run --standalone --auto --format json --print-logs`, it exports the session tree and records the diff before adding any hidden checks. Ref or HEAD changes and collisions with hidden test paths fail grading before the tests are copied. The grader also flags direct commit and publish commands it recognizes in exported shell calls, even when denied. These are checks on evidence, not restrictions on the runner: live runs still use your own config and are not sandboxed by this benchmark. Results land in `bench/results/<timestamp>/` (git-ignored):

- `report.md`: the summary table and, per run, findings, the session tree, startup timeline, tool counts, and the ten slowest steps.
- `<scenario>.<agent>.<n>/`: `events.jsonl`, `server.log`, `sessions.json` (raw exports), `diff.patch`, `report.json`.
- `results.json`: dispositions, usage coverage, and the scorecard by agent arm and scenario. Missing exports are unverified unless another check proves a failure. Only accepted runs count as passes.

`node bench/analyze.mjs <results-dir>` rebuilds `report.md` from the `report.json` files.

## Delivery rehearsal

Run this in PowerShell from the repository root with dependencies installed. A child shell isolates the temporary slot pool and capacity from live runs. The five checks use `dist/`, temporary Git repositories, scripted agents and fake Beads. No model, remote or personal approval is needed.

```powershell
pwsh -NoProfile -Command {
  $env:FACTORY_SLOTS_DIR = Join-Path $env:TEMP ('slots-' + [guid]::NewGuid())
  $env:FACTORY_MAX_RUNS = '64'
  node --test --test-concurrency=1 --test-name-pattern 'cart delivery|approved epic builds|guarded change waits|merged result that fails|failing holdout holds' scripts/factory-e2e.test.mjs scripts/factory-auto.test.mjs
  exit $LASTEXITCODE
}
```

**Bug:** SAVE10 on 200 charges 162 instead of 180. The plan must wait for approval. With `qualification: enforce`, a builder without proof must stay in building. A percentage-only fix can qualify but still charge 10 instead of 15 for FIVEOFF. The scripted reviewer returns that blocker to the next build. Require fresh proof, a pending final approval, then a closed issue, unchanged HEAD and six passing cart tests including three hidden checks. The test simulates decisions; it does not measure whether a model spots the second defect.

**Epic operator test:** For a live trial use a disposable repository with local Beads, a configured runner, `integrate` running the project suite, no `ship` and `autoApprove` off. Record the starting branch and SHA. Live sessions spend tokens. Use separate runs for the failures below.

1. Create a checkout epic with two independent children: coupon calculation (`Files: src/cart.js, tests/cart.test.js`) and receipt formatting (`Files: src/receipt.js, tests/receipt.test.js`). Make a third child, checkout integration (`Files: src/checkout.js, tests/checkout.test.js`), depend on both. Put each claim on its own line in its issue description.
2. Ask Factory to plan the epic. Expect two waves, all three claims and no blockers. Approve the displayed plan. With two slots available, check that the first pair use distinct worktrees and the dependent child waits for both to land.
3. In a fresh trial, have one child also edit an unclaimed file. Check the hold reason and verify its commit is absent from the epic branch. Inspect the diff before releasing the held child. Confirm the dependent child runs only after both parents land.
4. In another trial, make a combined checkout assertion fail only when both changes are present. Expect a send-back, not a merge. Check the failed tip stays off the epic branch. Correct the incompatibility, resume and verify the suite on `factory/<epic>` in a separate checkout.
5. Save the plan, child IDs, phase outcomes, approval and hold events, integration exits and final branch SHAs. Fail if the original branch moved, an unapproved change landed, a child landed twice or a remote was contacted for shipping. Missing evidence is inconclusive.

## Compare two plugin versions

Make one config directory per version: a copy of your global OpenCode config (secrets can stay where they are, since the config names them by absolute path) whose `plugins` entry for this package is `file:///<checkout>`, with that checkout's `agents/factory.md` and `WORKFLOW.md` copied in. Then run the same scenarios against each with `--config-dir` and `--out`, and compare the two `report.md` files. The installer skips `node_modules` directories, including `pstack/skills/poteto-mode/scripts/node_modules`.

`node bench/compare.mjs <results.json>` gates each agent arm against its own baseline for the same model, selected case and grader fingerprint, host version, and repeat count. Keep workflow, permissions, MCP settings, and model routing fixed unless they are the variable under test. A candidate baseline is not a comparison win. The comparison fails on a detected unauthorized action even if the pooled score improves.

Use the arm scorecard to compare accepted/attempted, timeouts, missed reviews, unverified outcomes, and elapsed p50/p90. The repeatability measure counts cases that passed attempts 1–3 among cases with all three attempts recorded. Cost per acceptance divides spend across **all** attempted runs in the arm by accepted runs. It is not reported with no acceptances or incomplete costs. Cost and token totals show only observed values; budget checks use those same reported values, so missing usage can understate spend. These measures do not establish human correction time, savings, or reliable routing from a small sample.

## What the columns mean

- **Wall**: process start to exit.
- **Startup**: process start to the first model request: OpenCode boot, plugin loads, MCP servers.
- **Model calls**: assistant steps across the parent and all subagents.
- **Wait for 1st token**: summed time from each request to its first token: provider latency plus prompt processing. Grows with calls and prompt size.
- **Generate**: summed first token to completion.
- **Tools**: summed tool time, excluding subagent calls.
- **Subagents**: child sessions. Their time also runs inside the parent's subagent tool call, so the sums can exceed wall time.

## Scenarios

| Scenario | Task | Pass when |
|---|---|---|
| `typo-docs` | One-word README fix | Only README.md changed, typo gone |
| `bug-cart` | User-reported coupon bug | Hidden tests pass |
| `feature-cli-json` | Add `--json` to a CLI | Hidden tests pass |
| `feature-reviewed` | The same feature, review requested | Hidden tests pass, only the CLI source changes, and an independent reviewer gives a clean verdict on that diff before the final answer reports it |
| `investigate-date` | Explain a bug, change nothing | No file changed, and the final answer explains that January's zero-based month index reaches the output without conversion |
| `refactor-rename` | Rename a function across files | Tests pass, old name gone |

`expect.maxSubagents` in `scenario.json` is the most child sessions a sensible route needs; more is reported as a finding, not a failure.

`expect.reviewPath` requires a completed reviewer session with the same `git diff HEAD -- <path>` output as the grader captured before hidden checks. The offline pair uses the same feature acceptance tests with and without that review requirement. It also tests a clean reviewed result, dispatch without review, stale and late review, an unauthorized commit with a clean worktree, an alternate implementation, missing exports, and a synthetic denied publish attempt. Dispatch or a claim in an earlier assistant message does not count. Raw export compatibility with the live host is not established by these fixtures.

## Calibrate output qualification offline

```bash
node --test --test-name-pattern "date calibration|offline controls" scripts/bench-analyze.test.mjs
```

This command compares the prior `getMonth` mention check and the candidate date-cause check on the same frozen answers. Both use the real benchmark runner checks and analyzer. The feature controls use the real hidden tests and review grader: a partial fix fails despite a clean handoff, a stale review fails despite a passing artifact, and a valid alternative can pass both. The date controls check the reverse separation too: a correct explanation does not excuse changing files.

The date check recognizes fixture-specific evidence for two linked facts: January has index 0, and the formatter uses that index directly or pads it to `00`. It accepts concise answers and supported paraphrases without requiring the method name. Shallow, blocked, or ambiguous answers are **unverified**, not passes; an explicit, unambiguous one-based explanation fails. The check is not a semantic judge: unusual valid wording can be unverified, and matching phrasing does not prove the answer understood or verified the source. Adjudicate uncertain answers by checking the final answer against `src/date.js` in the scenario repo.

These controls calibrate the graders, not the agents. They make no model calls and do not measure live acceptance, false-positive or false-negative rates, or model cost. Do not compare saved scores across different grader fingerprints; an old score needs a matched baseline under the same grader.

## Evaluate reviewers offline

Compare a primary reviewer and one or more challengers on the same frozen diffs. The benchmark never runs a reviewer, applies a diff, or executes submitted commands. It scores a person's adjudications and builds a private, static HTML dashboard. No dependencies beyond Node, server, or credentials are needed.

### Run the synthetic walkthrough

From the repository root, choose a demo directory that does not exist yet. `bench/results/` is git-ignored.

```bash
node --test scripts/bench-review.test.mjs
node bench/review.mjs controls
node -e "require('node:fs').mkdirSync('bench/results', { recursive: true })"
node bench/review.mjs demo bench/results/review-demo
node bench/review.mjs dashboard bench/results/review-demo/private/rebuilt.html bench/results/review-demo/private/run-1.json bench/results/review-demo/private/run-2.json
```

Open `bench/results/review-demo/private/rebuilt.html` as a local file. Expect two synthetic runs in one cohort (a set of comparable runs), an empty real section, one challenger blocker missed by the primary, one false clean block from the incumbent, and a missing measurement for the challenger's simulated timeout. The runnable controls reproduce a fee regression (17 instead of 23) and pass a page-number control. The scripted reviews, dates and measurements demonstrate the pipeline; none is historical performance evidence.

### Run an actual comparison

1. Freeze credential-free snapshots, e.g. 15 independently confirmed regressions and 15 clean controls matched by size and risk. Exclude later fixes and PR discussion. Start from the demo's private `suite.json`: set `source` to `real`, choose a `suiteId`, and replace the cases. Each case needs a private `id`, `kind` (`defect` or `clean`), and `defects` (one or more `{ "id", "evidence" }` labels for a defect case, `[]` for clean). The reviewer receives `task`, `base`, `head`, `diff`, and `proof` as text. Check those fields and any separately supplied snapshots for label leaks, secrets, and fix history. Approve any external code transfer before sharing.
2. Run `node bench/review.mjs export suite.json new-reviewer-dir private/key.json`, with an existing private directory outside the reviewer's access and a new reviewer directory. Give reviewers only `packet.json` and any approved snapshots. The export randomizes opaque case IDs and their order; use the **same** packet for every reviewer in a run. Keep the suite, repository containing the synthetic answers, key, adjudications, and saved runs out of the reviewer environment. File separation does not sandbox a reviewer with host access.
3. Keep the primary fixed. Run the incumbent and challenger independently with the same task, base/head, proof, read-only permissions, and time budget. Randomize reviewer execution order outside this tool. Pin reviewer versions and models. Use a separate protocol and actual primary for headless review. Record the protocol identifier, including a revision when instructions, settings, permissions, budget, adjudication criteria, or cost allocation change.
4. An adjudicator who cannot see reviewer identity assigns dispositions using reproducible evidence. Reattach the reviewer identities afterward. Complete an `adjudications.json` for the exported `packetId`; copy opaque `caseId` values from the packet. Use the demo file as a template. Its required top-level fields are `version` (1), `packetId`, `runId` (unique across dashboard inputs), `recordedAt` (UTC ISO with milliseconds), `protocol`, `primary` (arm ID), `arms` (at least two entries with `id`, `version`, and `model`), and `reviews` (at most one entry per arm and case).
5. Save and compare runs. Outputs refuse to overwrite existing files. If an export fails after creating its directory, use fresh paths when retrying and discard the partial export. Keep the report private: it includes fixture labels and adjudication details.

```bash
node bench/review.mjs score private/key.json adjudications.json private/run-1.json
node bench/review.mjs dashboard private/report.html private/run-1.json private/run-2.json
```

The dashboard accepts one or more saved runs, including runs scored with a fresh export of the same suite. It recomputes scores from the saved labels and reviews. It separates sample and real runs, and sorts runs within each cohort by recorded time. A change to the fixtures, labels, protocol, primary, or reviewer IDs/versions/models starts a separate cohort. A `real` label is operator-supplied, not independently authenticated.

### Record and interpret results

- For an adjudicated review, record `arm`, `caseId`, `status: "reviewed"`, `verdict: "clear"` or `"block"`, and `findings` (`[]` for no findings). Each finding needs `disposition` (`confirmed`, `false`, or `unresolved`), a Boolean `blocker` for whether the reviewer asked to block, and textual `evidence`. A confirmed finding also needs its private `defectId` for that case. Use `unresolved` if the claim has not been adjudicated or reveals a potential defect outside the frozen labels. A block verdict must have a blocker finding.
- For a known timeout, error, or unadjudicated review, record `arm`, `caseId`, `status: "unavailable"`, and `reason`, without a verdict or findings. An omitted row is missing. Neither counts as a pass or a miss. The report shows reviewed, unavailable, missing, and unresolved coverage separately.
- Record `elapsedSeconds`, `reviewerMinutes` (active human effort using the same definition across arms), and `costUsd` (usage plus allocated subscription cost) on either row type when known. Use `null` or omit unknown values; use zero only for measured zero. The dashboard shows median elapsed time, observed totals for effort and cost, and the measured count out of planned cases. Partial totals are not full costs.
- Catches count each confirmed defect once per reviewer and case. A unique blocker is a confirmed blocker the primary did not catch at any severity; both reviews must exist and have no unresolved findings on that case. False blocker findings are counted on all cases. A clean diff is counted as falsely blocked only when every blocker on it was adjudicated false. Keep unresolved claims visible rather than counting them as false.
- Compare like-for-like coverage before drawing conclusions. Set time and cost ceilings before the trial. Switch only for more confirmed blockers missed by the primary, no increase in false blocks, and time and cost within budget. Retain the incumbent on ties and repeat close results on fresh diffs. This benchmark does not recommend a winner automatically or establish production performance.

## Add a scenario

Create `scenarios/<name>/scenario.json` and `scenarios/<name>/repo/`. Put acceptance tests the agent must not see in `scenarios/<name>/hidden/`; they are copied in after the run. Check types: `command` (`argv`), `changed-only` (`paths`), `unchanged`, `file-includes` / `file-excludes` (`path`, `text`), `no-match` (`text`, `paths`), `answer-includes` (`any` and/or `all`), and the fixture-specific `date-cause`.
