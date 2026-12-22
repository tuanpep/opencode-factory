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

## Add a scenario

Create `scenarios/<name>/scenario.json` and `scenarios/<name>/repo/`. Put acceptance tests the agent must not see in `scenarios/<name>/hidden/`; they are copied in after the run. Check types: `command` (`argv`), `changed-only` (`paths`), `unchanged`, `file-includes` / `file-excludes` (`path`, `text`), `no-match` (`text`, `paths`), `answer-includes` (`any` and/or `all`), and the fixture-specific `date-cause`.
