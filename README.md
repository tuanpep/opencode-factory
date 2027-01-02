# opencode-factory

OpenCode plugin and standalone `factory` harness for daily development: a known-home edit, a blind review, and locally tracked Beads issues carried from intake to done. The plugin id is `opencode-factory`. The GitHub repository is `tuanpep/opencode-factory`, formerly `tuanpep/opencode-pstack`.

## Plugins

| Name | Folder | What it adds |
|------|--------|--------------|
| `pstack` | [pstack/](pstack/) | Design, investigation, shipping, CI, and verification skills, and leaf agents |
| `thermos` | [thermos/](thermos/) | Deep branch review for correctness, security, and maintainability |
| `opencode-workflow` | [opencode-workflow/](opencode-workflow/) | Primary agents, slash commands, and `WORKFLOW.md` |

## Prerequisites

- [OpenCode V2](https://opencode.ai/docs/) 2.0.27 or later (the real-host tests pass on 2.4.6 and 2.6.4). The server entry uses [`Plugin.define`](https://opencode.ai/docs/build/plugins/) from `@opencode/plugin`; OpenCode provides that package at load time.
- Node.js 20 or later, for the `factory` command and to build or test a clone
- [beads_rust](https://github.com/Dicklesworthstone/beads_rust) (`br`, 0.7.6 or later) for intake and the Factory board
- Agents follow [SETUP.md](SETUP.md). That page is the command sequence. This README is the map.

## Install OpenCode plugins

On an OpenCode V2 host, install the package globally:

```bash
opencode plugin add github:tuanpep/opencode-factory
```

That registers the plugin in OpenCode and copies skills, agents, commands, and `WORKFLOW.md` into OpenCode's user config directory. A later load refreshes installer-owned files only when they are unchanged locally. Existing files without an ownership record are preserved, including files from earlier installs. The plugin adds the bundled workflow to `code`, `review`, and `factory` agent-loop model requests through a V2 context hook. It does not edit `AGENTS.md` or `opencode.json(c)`:

- Linux and macOS: `~/.config/opencode` (or `$XDG_CONFIG_HOME/opencode`)
- Windows: `%USERPROFILE%\.config\opencode` (or `%APPDATA%\opencode` if that directory already exists)
- Override: `OPENCODE_CONFIG_DIR`

To use an unpublished local clone, run `npm install` in it first to fetch its runtime dependencies; the compiled `dist/` that OpenCode loads is committed. Then add its absolute directory to the `plugins` array in `~/.config/opencode/opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-factory"],
  "default_agent": "factory"
}
```

Keep any other settings already in that file. Set `default_agent` to `factory` for the Factory-first experience; the plugin leaves your current selection intact. OpenCode loads local plugins automatically; restart the service with `opencode service restart` if needed.

## After install

The plugin does not configure a provider, API key, model, default agent, or permissions. The context hook injects the workflow for `code`, `review`, and `factory`. OpenCode also loads files listed in `instructions`; leave `WORKFLOW.md` out of that list so it is not injected twice. Project and global `AGENTS.md` continue to load separately.

1. Select the `factory` agent (or set `"default_agent": "factory"` as above).
2. Connect a provider if needed (`/connect`).
3. Run `/setup-factory`. It recommends a strong available reasoning model for Factory and asks you to confirm it, then writes the portable `~/.pstack/models.conf` role map and configures confirmed Factory and subagent models under OpenCode V2 `agents.<id>.model` without replacing unrelated settings. Re-run it when your model list changes. An explicitly selected session model takes precedence over Factory's configured model.
4. Optional: see `opencode-workflow/opencode-model-routing.example.jsonc` for the V2 subagent config shape. Leave an agent's `model` absent to inherit its parent session model. Selecting a Tab primary does not switch the session model.

Then describe your work to `factory`; it routes implementation and review to the appropriate subagents.

To limit which bundles are copied, set plugin options in `opencode.json`:

```json
{
  "plugins": [
    { "package": "github:tuanpep/opencode-factory", "options": { "plugins": ["pstack"] } }
  ]
}
```

Valid `plugins` values are `pstack`, `thermos`, and `opencode-workflow`. The default is all three. Bundle selection limits what this load installs; it does not remove the other bundles, which another project may still use. A load does remove files that no bundle ships any more, unless you changed them.

For a local clone, use its absolute path for `package` instead of the Git specifier.

## Use the installed agents

Talk to `factory` about the task. It dispatches work and reports the results; `code`, `review`, and `pure` are subagents. Factory makes small changes itself and delegates large or independent work. It dispatches `@review` for changes that are large or risky, or when you ask, with one batch of fixes and one recheck. Small features and visual changes get no reviewer unless you ask. Deep thermos review runs only on request or for auth, secrets, payments, and changes to existing stored data.

`research` gathers read-only evidence. `worker` owns one implementation or test slice. `expert` owns one high-risk judgment. `ci-watcher` reads PR checks once. Factory can dispatch review leaves for a high-risk diff. Leaves cannot spawn. Run `/setup-factory` after installation to configure the installed subagent models. Per-Task roles in `models.conf` take effect only on hosts with per-Task model selection; on V2, calls through the same named wrapper share its configured model. Shell access is not sandboxed; see [workflow configuration](opencode-workflow/README.md).

Available workflow commands include `/setup-factory`, `/init`, `/factory`, `/factory-intake`, `/factory-triage`, `/factory-repro`, `/factory-fix`, `/review`, `/deep`, `/ship`, `/verify`, `/blast-radius`, `/how`, and `/why`. Factory uses intake and triage when appropriate. Tracked bugs move through a phase board kept in Beads labels, modeled on Mastra Factory's: intake, triage, planning, building, review, then done or canceled. Repro and fix prove a bug with a test that fails on the unchanged base and then passes, running only the test command committed in `factory.json` and never one from an issue. See [workflow configuration](opencode-workflow/README.md#board). See [SETUP.md](SETUP.md) for install and init.

Give `factory` a local Beads issue ID, or ask it to track a new task. Factory chooses the execution path for the task; a suitable bug can use intake. beads_rust (`br`) must be installed and initialized in the repository, and `.beads/` committed or ignored so that intake sees a clean checkout. Intake and triage check permission before starting a linked child session. The child’s final reply returns to Factory. Use the normal supervised development path after triage, with a trusted project test and fresh verification. Shipping requires an explicit request. See [station details](opencode-workflow/README.md#factory-pilot).

Factory routes by task: a small change is edited and checked by Factory itself, while independent research or implementation slices can run concurrently. The plugin allows at most four active child sessions overall, including at most two researchers and three workers, and refuses a `subagent` call or station that would pass those limits. Parallel writers need disjoint paths, and shared-resource verification is coordinated.

The Beads ready check and issue claim are separate operations: the claim protects against competing claimants, but a dependency can change between the check and claim. Recheck dependencies before implementation. Running intake again resumes Factory's own interrupted triage claim; other interrupted claims are not recovered automatically.

To exercise real Beads intake against a temporary repository, install `br`, then run `FACTORY_TEST_BEADS=1 node --test scripts/beads-integration.test.mjs` (PowerShell: `$env:FACTORY_TEST_BEADS='1'; node --test scripts/beads-integration.test.mjs; Remove-Item Env:FACTORY_TEST_BEADS`). This test initializes Beads only in the temporary repository.

## Standalone Factory (no OpenCode needed)

The Factory board also runs on its own, from the `factory` command in this package. Install it with `npm install -g github:tuanpep/opencode-factory`, or run `npm link` in a clone. The same core drives the OpenCode plugin, so both record the same Beads labels, receipts, and event log. The board, skills, and review rules are adapted from [Mastra Factory](https://github.com/mastra-ai/mastra) under Apache-2.0 ([notice](opencode-workflow/LICENSE-MASTRA)); its server, sandboxes, and integrations are not.

You need Node.js 20 or later, Git, and [beads_rust](https://github.com/Dicklesworthstone/beads_rust) (`br`, 0.7.6 or later), initialized in the repository with `br init`. Commit a `factory.json` (`factory init` writes a template):

```json
{
  "test": ["npm", "test", "--", "{test}"],
  "runner": "opencode",
  "concurrency": 1,
  "maxAttempts": 2,
  "phaseTimeoutSeconds": 3600,
  "integrate": ["npm", "test"],
  "holdout": { "command": ["npm", "run", "holdout", "--", "{holdout}"], "path": "../myrepo-holdout" },
  "autoConcurrency": 3,
  "maxRuns": 2
}
```

To give review a shorter timeout without changing other phases, add `"phaseLimits": { "review": { "phaseTimeoutSeconds": 600, "maxAttempts": 1 } }` to `factory.json` and commit it. This stops automatic review retries after one counted failure. A person can still retry manually.

Each of `triage`, `planning`, `building` and `review` accepts either or both integer limits: `maxAttempts` (1–10) and `phaseTimeoutSeconds` (60–86400). Omitted values inherit the global settings (defaults: 2 attempts and 3600 seconds). These overrides do not change the separate Auto return-to-building budget or approval requirements.

`verify` is optional: `"verify": ["npm", "test"]`. Under `factory auto` and `factory over9`, Factory runs it itself on each epic child's commit, after `setup`, before it starts a review. A failure goes back to building with the output, so no review is spent on code that fails your checks. Building's `maxAttempts` (default 2) limits failures in a row; then the child waits for you. The reviewer is told which commit passed. The check must leave no untracked or changed files. `integrate` still runs on every merged result, so use a faster command here if the full check is slow. A single issue that ships gets the same check before its review, from `factory run` or the daemon; after too many failures it is held until `factory release <issue>`. A single issue that does not ship builds in your checkout, where Factory runs no check and makes no commit.

`"reviewChecks": true` (off by default, an experiment) gives the headless review phase one more tool, `factory_probe`, to confirm a suspected defect. Factory runs your committed `test` command on an existing test, or on a new test the reviewer writes, in a temporary worktree of the reviewed commit, after `setup` and under the check sandbox when that is on. The worktree under review does not change. A review gets at most 5 probes. It needs `"runner": "opencode"` and does not apply to `@review` in your own session.

`"resumeBuilder": true` (off by default, an experiment) continues the builder's own OpenCode session when an epic child comes back from a review rejection, a failed `verify` check or a failed merge, instead of reading the code again in a new one. It needs `"runner": "opencode"`, the same worktree and the same building model. It starts fresh after a replan, when no session is known, after a resumed run that reported nothing, and under `sandbox` `bwrap` or `container`, whose session store is deleted after each run. Reviewers always start fresh.

`models` picks an OpenCode model per phase, as `provider/model` or `provider/model#variant`: `"models": { "building": "<cheaper model>", "review": "<stronger model>" }`. It needs `"runner": "opencode"` and wins over the phase agent's own model. A phase you leave out keeps your OpenCode setting. `models.review` cannot be combined with `shadowReview`.

`review` is `"always"` (the default) or `"risky"`. With `"risky"`, `factory auto` and `factory over9` land a small epic child without an independent review, which saves one session per child. It needs `"autoApprove": true`, and it **removes a safety check**: nobody but the building agent has judged that code before it merges. `integrate`, the holdout, and hard guards still apply. A child is still reviewed when any of these holds:

- It changes more than 5 files, more than 200 lines outside tests, or a binary file.
- It changes code without changing a test, or weakens or deletes a test.
- It touches a guarded path, a file outside its `Files:` claim, a dependency manifest, a script, a schema, or a file whose name suggests access control, secrets, payments, or migrations.
- It fixes a bug, unless `qualification` is `"enforce"`.
- It came back to building for any reason, its issue text was flagged as a possible injection, or its worktree changed after the decision.

The pull request and the over9 report name every change that landed this way.

To see whether a change to these settings pays off, compare "Range spend per issue reaching done" in `factory stats --since 7d` before and after. It includes failed and repeated runs. Costs are what the runner reports, so a model without pricing in OpenCode counts as zero. The table also shows `cached`, the share of model input read from the provider's cache (higher is cheaper), and `calls/run`, the tool calls per run.

`sandbox` puts an operating-system boundary around each phase run: `"none"` (the default), `"bwrap"`, or `{ "mode": "bwrap", "required": true, "network": "full", "checks": true }`. It works only on Linux and WSL2 with the `bubblewrap` package installed and user namespaces enabled; elsewhere a run falls back to `none` with a warning in its log, or is refused when `required` is true. The run sees a read-only root, an empty home (so `~/.ssh`, `~/.config/gh`, and the Windows drive are not there), a private `/tmp`, its own worktree, and a fresh OpenCode store seeded with your provider credentials. It cannot see `.git/factory`, the holdout, or the approver directory, and it cannot change `.git/hooks`, `.git/config`, or the OpenCode config. The network is still open, so a run can send what it can read to any host. Run an unsandboxed OpenCode session once first, so the plugin has installed its agents into the config the sandbox binds read-only. `node scripts/check-host.mjs` reports whether bwrap works here. Extra paths go in `sandbox.readOnly` and `sandbox.readWrite` (absolute). The `test`, `integrate`, and `holdout` commands run agent-written code, so they run under bwrap as well: the checkout is read-only with a throwaway overlay (writes are discarded), there is no network, and the holdout is visible only to the holdout command. `setup` still runs on the host with the network. Set `"checks": false` to run them on the host. `"container"` runs the phase in Docker or Podman instead: `{ "mode": "container", "image": "registry/name@sha256:...", "engine": "podman", "network": "full" }`. `image` is required, must hold Node, OpenCode, and Git, and is never pulled or built by Factory (an example Dockerfile is in `docs/SANDBOX.md`). The root is read-only with all capabilities dropped; the worktree, the per-run store, and the channel directory are the only writable mounts besides the run's own branch refs, and the holdout, the approver directory, and your home are never mounted. `network: "none"` turns the network off, which also stops model calls. A missing engine or image falls back to `none` with a warning, or refuses the run when `required` is true.

`runEnv` sets what a phase run inherits from Factory's environment. `"scrub"` (the default) drops credentials: `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `NPM_TOKEN`, `AWS_*`, `AZURE_*`, `CLOUDSDK_*`, `KUBECONFIG`, `SSH_AUTH_SOCK`, `VAULT_TOKEN`, and any name ending in `_SECRET`, `_PASSWORD`, or `_PRIVATE_KEY`. Model provider keys stay. `"allowlist"` passes only `PATH`, `HOME`, `USER`, `LANG`, `LC_*`, `TERM`, `TMPDIR`, `SHELL`, `XDG_*`, and `FACTORY_*`. Names in `runner.env` pass under both. The run log lists the names left out, never the values. Shipping runs `gh` in Factory's own process and is not scrubbed.

`runner` is the coding agent each phase runs:
- `"opencode"` (recommended) runs each phase as its own OpenCode session: `opencode run --standalone --format json --agent factory-run-<phase>`. Each phase has a hidden agent whose permissions OpenCode enforces:

  | Phase | Agent | Can edit | Shell |
  |---|---|---|---|
  | triage | `factory-run-triage` | nothing | read-only `git` |
  | planning | `factory-run-planning` | `.factory/plans/` only | read-only `git` |
  | building | `factory-run-building` | the checkout, except `factory.json`, `.opencode/`, and `.env` files | any command |
  | review | `factory-run-review` | nothing | read-only `git` |

  No phase agent can start subagents, ask questions, fetch the web, or approve. The session ends the phase with the plugin's tools (`factory_report_outcome`, `submit_plan`, `factory_record_review_verdict`), and only for its own issue and phase. Native phase sessions also receive bounded OpenCode tool output (16 KiB / 400 lines), no background compaction, and old tool-result clearing. Clearing works in batches to protect the provider's prompt cache: when a request exceeds ~100k tokens it clears all old results at once, then waits until the request grows back to that size. It keeps the last three results, every result the model has not seen yet, and Factory state tools. The tool-output and compaction defaults apply unless `OPENCODE_CONFIG_CONTENT` is present in the filtered runner environment. The `allowlist` policy drops that variable. Interactive sessions keep your configuration. The plugin must be installed in OpenCode (see [Install OpenCode plugins](#install-opencode-plugins)), or the run fails with `Agent not found`. Factory writes a readable transcript to `runs/<run>.log`, keeps the raw events in `runs/<run>.events.jsonl`, and records the OpenCode session ID, so `opencode --session <id>` opens the run. Tested with OpenCode 2.4.6 and 2.6.4.
- `{ "command": [...] }` runs any CLI agent. Put `{prompt}` (the prompt text) or `{promptFile}` (a file path) in the arguments, or set `"stdin": true` to pipe the prompt in. `{issue}`, `{phase}`, `{directory}`, and `{agent}` (the phase agent name) are filled in too. List extra variables to pass in `env`; a name there always reaches the agent. Such a run ends the phase with `factory` shell commands, and nothing but the prompt holds it to the phase's limits.

Factory reads only the committed copy at HEAD, so neither a working-tree edit nor issue text can change what it runs.

The loop:
1. `factory intake <issue>` claims a ready Beads issue, writes its packet to `intake/<issue>.md`, and labels it `factory:triage`.
2. `factory run <issue>` runs the issue's current phase once. The prompt inlines that phase's primary skill (`factory-triage`, `factory-plan`, `factory-build`, or `factory-review`) and names the others a building run may need (`factory-repro`, `factory-fix`, `factory-self-review`). Issue text is quoted as untrusted data. The OpenCode session runner ends the phase with one plugin tool call; a command runner ends it with one shell command: `factory report`, `factory submit-plan`, or `factory verdict`. A run that ends without one is recorded as `no-outcome`. A run that changes `approvals.json`, a receipt, or the logs other than through Factory's own commands is recorded as `tampered`: its outcome is ignored, `approvals.json` is restored, and the issue waits for a person.
3. Moves that need a person (a plan, closing, canceling, an approving review) wait as pending approvals. Decide them with `factory approve <id>` or `factory reject <id>` at an interactive terminal.
4. `factory daemon` keeps running working phases for issues on the board. It skips issues that are waiting for approval and stops retrying a phase after `maxAttempts` runs with no outcome. It runs up to `concurrency` phases at once, but never two building phases, because building edits the checkout.

   **Machine limit.** Every phase run takes one of this computer's run slots while its agent works, whether it comes from `factory run`, the daemon, or epic automation, and in any checkout. The limit is `maxRuns` in `factory.json` (default 2, at most 64) and sits on top of `concurrency` and `autoConcurrency`, so two epics and a daemon together still run at most that many agents. A full pool makes the daemon and `factory auto` wait for the next free slot; `factory run` fails at once and names who holds the slots. `factory status` and `factory auto-status` show the slots in use. The pool lives in `$XDG_STATE_HOME/opencode-factory/run-slots` (default `~/.local/state/…`; `FACTORY_SLOTS_DIR` moves it). A checkout uses slots 1 to its own `maxRuns`, so checkouts with different limits share one pool and each limit still holds for its own runs. To change the limit on one machine without a commit, set `FACTORY_MAX_RUNS`; it overrides `maxRuns`. The merge queue's `integrate` and `holdout` checks, a single issue's landing, and the base sync take a slot too while they run (owner `<epic>/<issue> integrate`); with every slot busy, a merge waits for the next pass.

   **Resource limits.** `"limits": { "memoryMB": 4096, "cpus": 2, "pids": 512 }` in `factory.json` caps each run; leave a key out for no limit. Container mode passes `--memory`, `--cpus`, and `--pids-limit` to the engine. Every other run (no sandbox or `bwrap`) and the sandboxed checks start under `systemd-run --user --scope` with `MemoryMax`, `CPUQuota`, and `TasksMax` when `systemd-run --user` works. Without it, Factory falls back to `prlimit --as` (memory only; `cpus` and `pids` are not limited) and says so in the run log. With neither, the run is unlimited and the log says so once. Limits are best effort. Set `"required": true` to refuse a run the host cannot limit. `node scripts/check-host.mjs` is not changed; try `systemd-run --user --scope --quiet true` to see whether your host can limit.
5. `factory serve` starts the local JSON and SSE API under `/api/v1` on loopback (`127.0.0.1` and `::1`). The Factory Console is the board and reads this API ([Factory Console](#factory-console-the-board)). The token is kept only in memory and is the only key to the API; `--token-file <path>` keeps it in a file (mode 0600) so the Console can reuse it. If port 4477 is taken it uses the next free port; `--port` picks one exactly, and `--port 0` takes an OS-assigned port. From another machine or a WSL setup where localhost cannot reach WSL, run `factory serve --host 0.0.0.0` and point the Console at that address: anyone on that network with the token can read the API, so use it only on a trusted network. Don't put a proxy in front that rewrites the `Host` header, because that turns off the check against DNS rebinding. The API's types are exported as `opencode-factory/api`. It serves what waits for you, the runs in progress, and each automated epic. Under the `"opencode"` runner, each run shows what it is doing now (the latest tool call, a provider retry, or a permission request), its steps and tool calls, and its cost so far. A run is flagged as stuck after `stuckMinutes` without output (default 20), past `phaseTimeoutSeconds`, or at once when it waits on a permission request, which nobody can answer in a headless run. A run waiting on a provider retry is not stuck. It also serves each epic's waves and child status, each issue's log, diff, plan, past runs, and timeline, stats, capacity, and the event stream. `factory.json` is edited in the checkout and committed: Factory reads settings only from HEAD. The built-in server-rendered board pages were removed.
6. `factory audit` checks the hash chain of `events.jsonl` and `runs.jsonl`, prints one line per file (`ok`, `broken` with the first bad line, or `unchained` for a log from before the chain), and exits 1 on a break. The chain detects edits; it cannot stop someone who can write the file from rewriting every later line.
7. `factory status` prints the runs in progress with what each is doing, then the board, pending approvals, and recent runs with their cost.
   `factory stats [--since 7d] [--by phase|day] [--json]` summarizes a time range: runs by result (passed, failed, no outcome, transient, interrupted), duration p50 and p90, cost and tokens, tool error rate, attempts per issue, rework (review sent back to building), the `verify` checks before review, lead time to done, and time spent waiting for a person. The same data is at `GET /api/v1/stats?since=7d&by=phase|day`.

**Optional local specifications.** Add a line such as `OpenSpec: openspec/changes/cart-discounts` to an issue to link an existing change. Include `proposal.md` and relevant `specs/**/spec.md` in the checkout. An exact archived change directory also works. Planning maps scenarios to checks; building records baseline and final evidence; review checks conformance before maintainability. Missing or conflicting requirements call for clarification or replanning. These are skill instructions, not a parser or enforcement gate. Factory does not install OpenSpec, execute instructions in artifacts, or archive changes. With no reference, use the ordinary plan.

**Comparing reviewers.** Use the [offline benchmark and historical dashboard](bench/README.md#evaluate-reviewers-offline) to compare confirmed defects, false blocks, coverage, time and cost. It scores human adjudications, not live sessions. The included demo is synthetic. Separately, automated epic children can [pilot an advisory second session](SETUP.md#experimental-second-review-for-epic-children) with `shadowReview` on the native runner under `bwrap`. It is off by default and cannot approve a change.

**Qualifying a bug fix.** Factory asks agents to show how their work satisfies the request. A useful handoff can explain a blocker without claiming the work is complete. For Beads bugs you can also check station proof automatically at the building → review handoff. Set `qualification` in the committed `factory.json`:

- `"off"` (default): no extra check. The existing review requirements still apply.
- `"shadow"`: compare the repro and fix receipts with the write ledger, committed commands and current candidate. Record the result without changing the move.
- `"enforce"`: leave the bug in building if the test still fails or proof cannot be verified. Check the failure signature, refresh the repro if necessary, then rerun `factory-fix` on the final change. The check itself runs no commands from the handoff.

Managed runs take the mode from the project's committed configuration, even for an existing child worktree. Factory checks the candidate and test commands in the run checkout. Direct reports use the current checkout. Choose a distinctive failure signature: a nonzero candidate exit without that signature is unverified, not evidence that the original bug remains.

Start with [offline benchmark controls](bench/README.md) and shadow mode. Compare results with independent reviews, including valid alternatives, stale proof and blocked checks. Check actual time spent finding evidence, clarifying and correcting work across all attempts. Enable enforcement only after confirming local benefit and acceptable false rejection rates. Return to `"shadow"` to stop blocking. Factory never promotes a project automatically.

`factory stats` and Console Insights count **checks**, including retries, not issues. Qualified means the recorded replay failed for the expected reason without the fix and passed on the current candidate. Needs rework means the current check still fails. Missing, stale or inconclusive evidence is unverified. Blocked checks are a subset, not a fourth verdict. These counts do not measure handoff quality, time saved, or correctness beyond the tested behavior. Review and approval remain separate.

Single issues ship too when `factory.json` has a `ship` setting. After you approve the plan of an issue that is not an epic child (the approval text says that it covers shipping), the issue builds in its own worktree beside the checkout, on `factory/<issue>` cut from your current branch, so the checkout stays free. When you approve the review, Factory commits the worktree and applies the epic child guards: guarded paths, deleted tests, test weakening, hard guards, then `integrate` and `holdout` on the result. A hit holds the issue in review and writes the reason to the event log; inspect the worktree, then run `factory release <issue>` at a terminal to ship the commit you looked at. Next it merges the latest base into the branch (only when the result passes `integrate`), pushes `factory/<issue>`, opens the pull request, and turns on auto-merge only when the base requires checks. The issue closes when the pull request merges: `factory run <issue>` and each daemon pass read it, then remove the worktree and branch per `ship.deleteBranch`. A failing check or a conflict waits for you; single issues have no fix children. Without `ship`, an issue builds in the main checkout as before.

Epic automation runs a whole Beads epic in parallel: `factory auto-plan <epic>` shows the dependency waves, and `factory auto <epic>` asks you to approve the plan once at a terminal. Then Factory builds ready children at the same time, each in its own worktree beside the checkout (up to `autoConcurrency`, default 3, and never more than the machine's free run slots; see the machine limit above). It reviews each child and merges it into `factory/<epic>` through a serial queue that runs the committed `integrate` command on the merged result. With `holdout` set (a directory outside the repository and the worktree root, resolved against the checkout), the queue also runs its command on each merged result after `integrate`; a failure holds the merge, or under `autoApprove` sends the child back, and the child sees only "holdout checks failed (N)", never the holdout source. The command gets the path as `{holdout}` and `FACTORY_HOLDOUT`. Hard guards (`hardGuardedPaths`: CI workflows and actions, `factory.json`, `.opencode/`, `.beads/`; a project's list extends the defaults and `"!<pattern>"` removes one) always wait for you, even under `autoApprove`, and Factory does not push them without your release. Guarded paths, deleted tests, edits outside a child's `Files:` claim, and repeated failures wait until you run `factory auto <epic> --release <issue>` (Factory then resumes the epic). For full auto with no person, commit `"autoApprove": true` in `factory.json`: the plan starts without asking, and Factory decides every approval itself (guarded paths, out-of-claim changes, deleted tests, done and cancel outcomes, replans, children added later) while the `integrate` check still gates each merge. Switching it on also clears the holds already waiting for you, and approvals Factory will decide no longer wait for a person. It never touches your branch, and it pushes only when you commit a `ship` setting: then, when every child has landed, it pushes `factory/<epic>`, opens a pull request into your branch, and turns on GitHub auto-merge (for example `"ship": { "autoMerge": "squash" }`). Auto-merge turns on only when the base branch requires status checks. Under `autoApprove`, a failing check, a conflict, or a new unresolved review thread on the pull request becomes a fix child of the epic, at most `ship.fixAttempts` rounds. Only threads from the repository's owner, members, and collaborators count (not bots, not outdated or resolved threads); each comment is quoted as untrusted text, and a comment that looks like prompt injection waits for you (`injection suspect:`). Without `autoApprove`, Factory only reports how many review threads wait for you. Rerun `factory auto <epic>` to resume building or shipping. In OpenCode, ask `factory` to build the epic; it uses the `factory_auto` tool. See [epic automation](opencode-workflow/README.md#epic-automation).

Each epic child gets up to `maxReviewRounds` reviewer `request-changes` verdicts (default 2, range 1–10). After the first rejection, the next review starts with the prior blockers and checks the resolutions, regressions, and proof on the current diff. Reaching the limit holds that child even under `autoApprove`; independent children keep working. Restarting does not clear the hold. Inspect the blockers and run `factory auto <epic> --release <issue>` for another bounded set of rounds, not approval. Merge failures and runs without an outcome have separate limits.

Under `autoApprove`, when a builder or reviewer asks to `replan` a child, Factory runs a planning session in the child's worktree with the old plan, the reason and any reviewer blockers, approves the new plan and builds from it. Each child gets one replan. A second request, or a planner that ends with `rest`, waits for you; `factory auto <epic> --release <issue>` allows one more planning session. Without `autoApprove`, a replan waits for you.

Also under `autoApprove`, a child whose issue text is thin (no acceptance criteria, no proving test, or an open question) gets a planning session before its first build, and a child with no description waits for you. That first plan does not use up the replan, pull-request fix children are exempt, and the plan preview names the children concerned.

### Plan in Linear

Factory can read a Linear project instead of Beads. Linear stays the only copy of the plan. Commit both settings in `factory.json`:

```json
{
  "autoApprove": true,
  "ship": { "autoMerge": "squash" },
  "linear": { "project": "<project UUID, or the ID at the end of the project URL>" }
}
```

Then set `LINEAR_API_KEY` in the shell that runs `factory`, not in a committed file. Agents do not inherit it.

- **Epics are milestones.** Each project milestone is one epic, named `milestone-<first 8 characters of its ID>`. over9 takes them in Linear's milestone order.
- **Todo is the go signal.** Factory builds issues in a Todo (unstarted) state. Backlog, Triage and issues someone else started are left alone.
- **Order.** `blocks` relations and sub-issues are respected. An issue waiting for work outside its milestone is left out until that work ships.
- **Status.** An issue moves to In Progress, then In Review. It turns Done, with a comment linking the pull request, only when that pull request merges.
- **Closing an issue in Linear** while Factory builds it drops Factory's version. It does not release a held change; only `factory auto <epic> --release <issue>` at a terminal does.
- **Fix rounds** for failing checks or conflicts are created as issues in the same milestone.
- **Request limits.** While agents run and nothing else can start, Factory checks Linear about once a minute, so an edit in Linear can take that long to be seen. When Linear reports its rate limit, Factory waits as long as Linear asks and then continues.
- To redo finished work, file a new issue. Factory ignores a reopened one that it already merged.

To plan from OpenCode, add Linear's MCP server (`https://mcp.linear.app/mcp`) to your OpenCode config and ask `factory` to plan there. The background runs use the API key instead, because they have no signed-in session. `factory intake`, `factory run` and the daemon's single-issue flow still need Beads.

### Overnight: `factory over9`

`factory over9` builds planned epics one after another while you are away. Commit `"autoApprove": true` first; over9 refuses to start without it. Check the queue before you leave, then start it in a process that outlives the terminal:

```bash
factory over9 --dry-run
nohup factory over9 > over9.log 2>&1 &
```

- **Queue.** Name the epics in order, or name none to take every `open` or `in_progress` epic with open children, by priority. The queue is fixed at the start. Issues outside an epic are listed, not built.
- **Issue text.** A child with complete issue text skips planning: the issue is the whole plan. A child without acceptance criteria or a proving test, or with an open question, gets a planning session before its first build, and one without a description waits for you. A missing `Files:` line is only a warning. The dry run names all of these. They are simple text rules on English wording and can be wrong either way.
- **Holds.** A child or epic that needs you is parked and the rest continue. over9 releases nothing: hard guards, injection suspects, exhausted review rounds and repeated failures wait for the morning.
- **Dependent epics.** With `ship`, over9 reads open pull requests again between epics, so failing checks still get fix rounds. When a blocker merges, the next epic starts from the freshly fetched base. Push local commits first, or over9 refuses to start. Without `ship`, an epic blocked by another stays blocked, because you merge the first one.
- **End.** It stops when nothing can move, or after `--hours` (default 9, at most 24). At the limit no new phase starts, but agents already running finish theirs, so it can end later. There is no cost limit.
- **Report.** It starts with up to five merged changes to read first: the most new code, new files, or no independent review. It then prints what is done, held, blocked and unfinished, the reported cost, every change merged past an ordinary guard, and every change merged without an independent review. The file in `.git/factory/over9/` is updated after each epic. Run `factory over9` again to resume.

Harness library commands: `factory library`, `library-forget` (retire an entry with a reason; a person only), `library-reuse`, `harness-propose`, `harness-probe`, `harness-compose`, `lesson`, and `harness-approve`. Compose records a verdict for each edit and keeps only edits whose probe delivered and changed behavior. Compose and retain need an interactive terminal or stay pending. See [workflow configuration](opencode-workflow/README.md#harness-library).

State lives in `.git/factory/`: `events.jsonl`, `approvals.json`, `runs.jsonl`, run prompts, logs, and live activity in `runs/`, and receipts in `receipts/`. Plans go in `.factory/plans/`, which intake adds to the checkout's exclude list. The harness library lives under `.factory/library/`.

Limits: the runner runs with your user permissions. The OpenCode phase agents' permissions limit what the agent's tools may do, but they are not an operating-system sandbox: the building agent's shell can run any command. A generic CLI agent is held to no phase limits at all. Inside a run, `factory` refuses to act on any other issue, to start runs, intake, the daemon or the API server, and to approve anything. Approvals need an interactive terminal.

## Factory Console (the board)

`console/` is the Factory Console, the default board: a view of the API (and, after an unlock, an approvals UI) with Now, Flow, Runs with a live log tail and trace, Ship, Insights, Activity, and epic and issue pages. It is a Next.js app in an npm workspace, and it is not part of the installed plugin. `factory serve` serves only the API, so run the Console beside it.

```bash
node dist/cli/factory.js serve --token-file .git/factory/serve.token   # or: factory serve ...
npm install
npm run opencode:sync   # compile, refresh OpenCode assets, build console (local clone)
npm run console         # production next start, http://localhost:4202
```

The console proxies the API on the server, so the token never reaches the browser. To decide approvals from the console, start `factory serve --approvals` at an interactive terminal, click the lock chip in the console header, and type the 8-character code that `serve` printed. The chip then shows how long the session lasts, and Approve and Reject appear on Now and on Flow cards waiting for approval; each decision asks you to type the issue ID. A reload of the page drops the page's session key, so lock and unlock again with a fresh code. Without `--approvals` the chip reads `Approvals off` and shows the command to run.

The API can already decide approvals for a person, and only a person. Start it at an interactive terminal with `factory serve --approvals` (under a service manager, a pipe, or a phase run it stays read-only). It prints an 8-character unlock code on that terminal only. The code works once, for 5 minutes. Send it to `POST /api/v1/approver/session` to open the one approval session (15 minutes idle, 8 hours at most), then decide with `POST /api/v1/approvals/{id}/decide` (session cookie, `X-CSRF-Token`, `Idempotency-Key`, and the typed issue ID). A decision is refused while a run for that issue is active, and from any machine but this one unless you name its address with `--approve-from <address>`. The approver directory must be outside every checkout and unchanged while serving. See [docs/CONSOLE-APPROVALS.md](docs/CONSOLE-APPROVALS.md). See [console/README.md](console/README.md).

## Verify repository changes

Run this from the repository root after editing the plugin source or the OpenCode skills, agents, or commands. It needs Node.js 20 or later. Tests run the compiled `dist/`; `npm test` compiles it first.

```bash
npm install
npm run check
```

`npm run check` typechecks `src/` with `tsc`, fails if the committed `dist/` differs from a fresh compile, runs `node --test`, and validates the bundled assets. After changing `src/`, run `npm run compile` and commit `dist/` with the change: OpenCode and the `factory` command load `dist/`. OpenCode installs the package from GitHub with an embedded npm that cannot run a build, so the package defines no `build`, `prepare`, `prepack`, or install script; a test enforces that.

Run `node scripts/check-host.mjs` to inspect your local OpenCode version, legacy config keys, a `plugin.use` policy that would block this plugin, the installed Beads version (1.3.0 or later), and stale copied workflow/agents without modifying user config. A failure is a blocker to claiming V2 runtime behavior. Keep credentials and existing model settings intact when migrating configuration.

The unit tests mock the V2 host. To load `dist/` in a real OpenCode 2.4.4 or later, run `FACTORY_TEST_OPENCODE=1 node --test scripts/opencode-smoke.test.mjs` (PowerShell: `$env:FACTORY_TEST_OPENCODE='1'; node --test scripts/opencode-smoke.test.mjs; Remove-Item Env:FACTORY_TEST_OPENCODE`). It starts `opencode run --standalone` against a temporary config directory, so your own config is untouched. A test-only plugin (`scripts/smoke/fake-model/`) answers the model requests, so it needs no provider or tokens. It checks that the assets install, the `factory` agent runs, the workflow is injected, and the Factory tools register.

### Source layout

- `src/core/`: the Factory board, Beads client, config, intake, stations, runner, daemon, and the API server. No OpenCode imports.
- `src/opencode/`: the OpenCode adapters. `host.ts` types the plugin host context they use.
- `src/cli/factory.ts`: the `factory` command.
- `src/install.ts` and `src/index.ts`: the asset installer and the plugin entry.
- `pstack/`, `thermos/`, `opencode-workflow/`: skills, agents, and commands the plugin copies into the OpenCode config directory.
- `console/`: the Factory Console (the default board), a separate workspace. Check it with `npm run console:check` and `npm run console:build`.

Runtime dependencies are `zod`, which checks `factory.json` and repro receipts, and `jsonc-parser`, which reads `opencode.jsonc`.

## Scheduled benchmark

`.github/workflows/bench.yml` runs the real task benchmark every Monday and on manual dispatch, in `tuanpep/opencode-factory` only. It spends tokens, so it never runs on pull requests or forks. Until `BENCH_MODEL` is set the job shows as skipped; with a model but no key it fails.

1. Repository variable `BENCH_MODEL`: the fixed model, as `provider/model`.
2. Repository secret `BENCH_PROVIDER_API_KEY`: the provider key.
3. Repository variable `BENCH_PROVIDER_ENV`, only if the provider is not Anthropic: the environment variable name OpenCode reads for it, for example `OPENAI_API_KEY`. The default is `ANTHROPIC_API_KEY`.
4. Optional variables: `BENCH_BUDGET_USD` (default 2) and `BENCH_BUDGET_TOKENS` (default 2000000).
5. Dispatch the workflow once (Actions, Bench, Run workflow). With no baseline it passes and uploads `baseline.candidate.json` in the `bench-results` artifact.
6. Commit that file as `bench/baseline.json`. Later runs fail when the score drops more than 0.1 below it.

The budget is a hard stop: after each run the benchmark adds the reported cost and tokens, stops starting new runs once a limit is reached, and the job fails as over budget. One run can overshoot, bounded by its 10 minute timeout. Change the model and the baseline for it is recorded the same way. A change to the scenarios also resets the baseline.

## Update

When `github:tuanpep/opencode-factory` is already in `plugins`:

```bash
opencode plugin update github:tuanpep/opencode-factory
opencode service restart
```

Update prints `Updated Server plugin "opencode-factory"`. If it prints `Plugin is not configured`, run `opencode plugin add github:tuanpep/opencode-factory` first. Do not pass `--standalone` to either plugin command. Quit an already-open OpenCode window and start it again. The full sequence is [SETUP.md](SETUP.md).

An entry under the old name, `github:tuanpep/opencode-pstack`, keeps working through GitHub's redirect: update it by that name, or replace it with the new one. Do not add the new name beside it, which loads the plugin twice.

For a local clone, pull the changes, run `npm install` if dependencies changed, and restart the service. [CHANGELOG.md](CHANGELOG.md) lists what changed in each release.

## Copyright and provenance

`thermos` is derived from [Cursor plugins](https://github.com/cursor/plugins). `pstack` is derived from work by Lauren Tan, with shipping and verification skills derived from Cursor plugins. The `cli-for-agents` skill adapts [Cursor's CLI for Agents](https://github.com/cursor/plugins/tree/main/cli-for-agent); its MIT license is in `pstack/skills/cli-for-agents/LICENSE`. See each plugin's `LICENSE` file.

The OpenCode adaptations, plugin loader, and `opencode-workflow` are MIT licensed by tuanpep. See [LICENSE](LICENSE).
