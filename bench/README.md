# Real-world task benchmark

Measures where the time goes when OpenCode with this plugin does a real task. It runs your own OpenCode, config, MCP servers, and models, so each run spends tokens.

## Run

```bash
npm run bench:startup                       # offline: plugin setup cost and system text per agent, no model
npm run bench:board                         # offline: collectBoard with simulated slow bd show (parallelism)
npm run bench -- --list                     # list the scenarios
npm run bench -- --scenario bug-cart        # one scenario with the factory agent
npm run bench -- --agent factory,code       # every scenario, factory against the direct code agent
npm run bench -- --repeat 3 --scenario typo-docs   # repeat to see variance
```

Options: `--scenario a,b`, `--agent a,b`, `--repeat n`, `--model provider/model`, `--timeout seconds` (default 1200), `--out dir`, `--keep` (keep the temp repo), `--config-dir dir` (run OpenCode with `OPENCODE_CONFIG_DIR=dir`; only honored in standalone mode, which the runner always uses). Set `OPENCODE_BIN` if `opencode` is not found.

Each run copies `scenarios/<name>/repo` to a fresh git repo, runs `opencode run --standalone --auto --format json --print-logs` with the scenario prompt, exports the parent session and every subagent session, then copies the scenario's `hidden/` files in and runs its checks. Results land in `bench/results/<timestamp>/` (git-ignored):

- `report.md`: the summary table and, per run, findings, the session tree, startup timeline, tool counts, and the ten slowest steps.
- `<scenario>.<agent>.<n>/`: `events.jsonl`, `server.log`, `sessions.json` (raw exports), `diff.patch`, `report.json`.

`node bench/analyze.mjs <results-dir>` rebuilds `report.md` from the `report.json` files.

## Compare two plugin versions

Make one config directory per version: a copy of your global OpenCode config (secrets can stay where they are, since the config names them by absolute path) whose `plugins` entry for this package is `file:///<checkout>`, with that checkout's `agents/factory.md` and `WORKFLOW.md` copied in. Then run the same scenarios against each with `--config-dir` and `--out`, and compare the two `report.md` files. The installer skips `node_modules` directories, including `pstack/skills/poteto-mode/scripts/node_modules`.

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
| `feature-reviewed` | The same feature, review requested | Hidden tests pass |
| `investigate-date` | Explain a bug, change nothing | No file changed, answer names `getMonth` |
| `refactor-rename` | Rename a function across files | Tests pass, old name gone |

`expect.maxSubagents` in `scenario.json` is the most child sessions a sensible route needs; more is reported as a finding, not a failure.

## Add a scenario

Create `scenarios/<name>/scenario.json` and `scenarios/<name>/repo/`. Put acceptance tests the agent must not see in `scenarios/<name>/hidden/`; they are copied in after the run. Check types: `command` (`argv`), `changed-only` (`paths`), `unchanged`, `file-includes` / `file-excludes` (`path`, `text`), `no-match` (`text`, `paths`), `answer-includes` (`any` and/or `all`).
