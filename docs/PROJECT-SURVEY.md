# Project survey

A snapshot of where opencode-factory stands, so later work can start here instead of exploring the repository again. README.md is the user map, SETUP.md is the install sequence, and CHANGELOG.md is the release history. This page is the maintainer's view of the code: what each part is, where it lives, how it is tested, and what is still open. [PROJECT-PROFILE.md](PROJECT-PROFILE.md) holds the direction: the vision, decision rules, roadmap, and improvement backlog.

- Surveyed at: v0.15.0 (2026-12-20)
- Check: `npm run check` passes (278 tests: 274 pass, 4 skipped, the opt-in Beads integration (2) and two real OpenCode tests). The real OpenCode tests pass on 2.4.6 and 2.6.4. `npm run console:check` passes (272 tests in 45 files) and `npm run console:build` succeeds
- Last verified against the code: 2026-12-20 (line counts, test counts, asset counts, and `npm run check` rerun)
- Keep it current: see [Updating this survey](#updating-this-survey).

## What the project is

One npm package with two front ends that share one core:

1. **An OpenCode V2 server plugin** (`dist/index.js`, plugin id `opencode-factory`). On every load it copies skills, agents, commands, and `WORKFLOW.md` into the OpenCode config directory. It registers Factory tools and commands, injects the workflow text into the `code`, `review`, and `factory` agent requests, and enforces limits on child sessions.
2. **The standalone `factory` command** (`dist/cli/factory.js`). It runs a Beads-backed phase board without OpenCode: intake, phase runs through a configured coding agent, approvals, a daemon, the API server, and epic automation.

Both write the same state: Beads labels, `.git/factory/` events, approvals, runs, and receipts.

The install source is `github:tuanpep/opencode-factory`. The old name `tuanpep/opencode-pstack` redirects, and the code still detects both names in user configs. The license is MIT. The board, skills, and review rules are adapted from Mastra Factory (Apache-2.0, `opencode-workflow/LICENSE-MASTRA`).

## Hard constraints

- **The committed `dist/` is what runs.** OpenCode installs from GitHub with an embedded npm that cannot build, so the package has no `build`, `prepare`, `prepack`, or install script, and a test enforces that. After editing `src/`, run `npm run compile` and commit `dist/` with the change. `check-dist` fails on drift.
- **`@opencode/plugin`** is an optional peer dependency. OpenCode redirects that import at load time. The adapters type only a hand-rolled subset, `HostContext` in `src/opencode/host.ts`, so tests can pass fakes.
- **`src/core/` imports nothing from OpenCode.** OpenCode code lives in `src/opencode/`.
- **The only runtime dependencies** are `zod` (checks `factory.json` and receipts) and `jsonc-parser` (reads `opencode.jsonc`).
- **The plugin package stays at the repository root.** npm cannot install a git subdirectory. `console/` is a workspace, kept out of the package by `files`, and its dependencies live in `console/package.json` only. The two-dependency rule covers the plugin package, not the console.
- **Node 20 or later.** CI runs Ubuntu and Windows on Node 20 and 24 (`.github/workflows/check.yml`).
- **Trust boundary:** Factory reads `factory.json` only from the committed copy at HEAD. It never runs a command that comes from issue text. Runners are not OS-sandboxed; under the OpenCode session runner each phase agent's permissions limit its tools.
- **Writing style for docs and skills:** plain, short, declarative sentences. Skills are checked by `scripts/verify-opencode.mjs`.

## Repository map

| Path | What it holds |
|---|---|
| `console/` | The Factory Console, the default board: a read-only Next.js app (Mantine and `@mantine/charts` with the Studio Ant-on-Mantine theme, next-intl, TanStack Query, nuqs, Vitest, Playwright) with six destinations: Now, Flow, Runs (timeline and run trace), Ship, Insights, and Activity that reads `factory serve`'s `/api/v1` API through a server-side proxy. An npm workspace named `@opencode-factory/console`, not part of the published package. Imports API types only, from `opencode-factory/api`. Agent UI/UX uses the [fe-devkit](https://github.com/tuanpep/fe-devkit) plugin (`console/.cursor/skills/project-binding.md`, `console/AGENTS.md`). See `console/README.md` |
| `turbo.json` | Turborepo tasks for the console: `dev`, `build`, `check`, `test` |
| `src/index.ts` (90 lines) | Plugin entry. `Plugin.define({ id, setup })`: installs assets, registers the adapters, adds the context hook. The hook sends every `WORKFLOW.md` section to `factory` and `code`. `review` gets every section except **Daily loop** and **Place the change**. Other agents get none. Setup returns the run activity watcher's stop function as the plugin cleanup |
| `src/install.ts` (479) | Asset installer: config-directory resolution (XDG, Windows, `OPENCODE_CONFIG_DIR`), ownership records, refreshing only unchanged files, JSONC merge |
| `src/cli/factory.ts` (522) | The `factory` command (argument parsing, actor guard for `FACTORY_RUN`, interactive approvals) |
| `src/core/` | Board, Beads, config, intake, stations, runner, daemon, auto, harness library, API server (see below) |
| `src/opencode/` | Thin adapters from core to OpenCode tools, commands, and hooks |
| `dist/` | Compiled output. Committed, and must match `src/` |
| `pstack/` | Skill bundle, 55 skills: Poteto Mode, 22 `principle-*` skills, shipping, CI, verification, and swarm skills. Agents `ci-watcher`, `comments`, `expert`, `research`, `worker`. Command `/setup-factory` |
| `thermos/` | Deep review bundle: skills `thermos`, `thermo-nuclear-review`, `thermo-nuclear-code-quality-review`. Agents `thermos-review`, `thermos-quality` |
| `opencode-workflow/` | `WORKFLOW.md`. Agents `factory`, `code`, `review`, `pure`, `learn`, `factory-triage`, and the hidden primary phase agents `factory-run-triage`, `factory-run-planning`, `factory-run-building`, `factory-run-review` (deny-all permission profiles opened per phase). Commands `/factory`, `/review`, `/deep`, `/ship`, `/verify`, `/how`, `/why`, `/init`, `/learn`, `/fix-ci`, `/architect`, `/poteto-mode`, `/thermos`. Station skills `factory-*`, plus `continual-learning`. `WORKFLOW.md` sections: Daily loop, Keep round trips few, Place the change, Compact evidence, Guardrails. `SKILL-ROUTING-REPLAYS.md` specifies model replay cases (not yet run) |
| `scripts/` | Test files (`*.test.mjs`), `run-tests.mjs`, `check-dist.mjs`, `verify-opencode.mjs` (asset validation), `check-host.mjs` (inspects a local OpenCode install without changing it: host version, legacy keys, `plugin.use` policies that block the plugin, the Beads version, stale assets, and a note when the repository's `factory.json` sets `integrate` without `setup`), `smoke/fake-model/` (test-only OpenCode plugin that answers model requests through `session.http.request`), `init-repo.mjs` (writes the `AGENTS.md` template that `/init` uses), `verify-replay.mjs` (diagnostic with a synthetic negative control: a tool whose handler runs before authorization must be caught) |
| `SETUP.md` | The install sequence agents follow: check host, install, update, local clone, settings to leave alone, verify installed files, init a repository, models, first command |
| `bench/` | Real task benchmark (spends tokens): scenarios `bug-cart`, `feature-cli-json`, `feature-reviewed`, `investigate-date`, `refactor-rename`, `typo-docs`. Scripts `run.mjs`, `analyze.mjs`, `startup.mjs` (offline plugin setup cost) |

## Core modules (`src/core/`, about 7,600 lines)

| Module | Lines | Role |
|---|---|---|
| `auto.ts` | 370 | Epic automation entry point; `previewEpic`, `startEpic`, `runAuto`, `releaseChild`, and detached spawn live here, the rest in `auto/*` below, and it re-exports the whole public API. Behavior: `bd swarm validate` waves, `Files:` claims, parallel worktree builds (`autoConcurrency`, each run holding a machine run slot; an epic waiting for a slot keeps polling), per-child review, and a serial merge queue onto `factory/<epic>` that runs `integrate` and moves the branch with compare-and-swap. Holds, release (a guard release covers only the commit that was held), stop, and `autoApprove` (full auto). Names an open epic that blocks the plan (`openBlockers`), warns when `integrate` has no `setup`, and holds (not sends back) a child whose merge check cannot find a program (exit 127). Retries startup Beads reads 3 times and a failed scheduler pass up to 8 times with a doubling wait (at most 5 minutes; `tickBackoffSeconds`). A hold whose cause is passing (`isPassingFailure`: Beads busy, a git lock, the network) is marked `holdRetry` and cleared by Factory after 1, 2, then 4 minutes (`MAX_HOLD_RETRIES` 3) while the epic keeps polling; any other hold waits for a person. Each pass records orphaned runs (`recoverOrphanRuns`) and waits out `retryDelay` before rerunning a phase whose last run failed transiently. Recreates a missing child worktree or phase label before a run. When finished, hands off to `ship.ts` (`shipAuto`) and closes the epic in Beads on merge. Before every push `syncWithBase` fetches the base into `refs/factory/ship-base/<epic>` and, when the epic branch lacks it, merges it in the integration worktree, runs `setup` and `integrate`, and moves the epic branch with compare-and-swap (`ship-base-merged`); a conflict (`ship-base-conflict`) or failing check (`ship-base-check-failed`, recorded as `ShipState.baseCheck`) makes the pull request wait. `shipAuto` syncs again, at most three times a call, when GitHub reports the pull request behind or conflicting after a sync found it current. The merge queue lands a child whose commits change no file only when its head is not already on the epic branch. Under `autoApprove`, a pull request with a failing check or a conflict starts a fix round (`startShipFix`): a new child of the epic (`AutoBeads.create`), recorded in `state.shipFix`, built off the epic tip (with the fetched base merged in for a conflict or a failing base merge); `runAuto` then loops back to building and ships again. `ship.fixAttempts` bounds the rounds |
| `auto/epic-state.ts` | 439 | Epic state and holds: `AutoState`/`ChildState` types, state files, the epic lock, `Files:` claim parsing, blockers, the shared `Runtime` object, hold and retry-hold helpers (`isPassingFailure`, `isApprovalHold`), release requests, and `describeAuto` |
| `auto/schedule.ts` | 386 | Child scheduling: one `autoTick` pass (ready children, claim overlap and guarded-path serialization, run slots, approvals under `autoApprove`, retry waits), child worktrees and plan files, the phase run prompt section, and return-to-building |
| `auto/guards.ts` | 40 | `guardReasons`: guarded paths, deleted tests, test weakening (`weakeningFindings` diffs the child's test, snapshot, and coverage-config files), and changes outside the issue claim; `hardGuardHits` and `hardGuardReason`: `hardGuardedPaths` hits, which hold for a person even under `autoApprove` (a failure hold, so `autoApprove` does not clear it). Only `weakeningFindings` runs git |
| `test-guard.ts` | 110 | `testGuardFindings(diff, { sourceChanged })`: pure rules over a unified diff of test files. Net removed assertions (JS/TS, Python, Go tables), added skip or focus markers, lowered coverage thresholds (vitest, jest, nyc, c8, coverage.py, `package.json`), and snapshot changes with no source change (`snapshot`, logged only). Heuristics: assertions are counted per line by regex, so a helper that wraps assertions or a refactor into a shared helper reads as removal; a threshold is compared by key (`lines`, `branches`, `statements`, `functions`, `fail_under`) between removed and added lines; other languages use the JS table. Not wired into the review prompt: the review runs before the merge diff exists |
| `auto/merge-queue.ts` | 178 | The serial merge queue: `mergeChild` (commit, guards, merge into the integration worktree, `setup`/`integrate`/`holdout`, compare-and-swap branch move), `finish`, `sendBack`, and reopen-to-building |
| `auto/ship-watch.ts` | 444 | Shipping a finished epic: pull request body, `shipAuto` and its watch loop, `syncWithBase`, `startShipFix`, `reviewPass`, `epicShippingPending`, and `continueEpicAutoAfterBuild` |
| `ship.ts` | 494 | The ship step: push `factory/<epic>`, open the pull request with `gh`, turn on auto-merge only when the base branch requires status checks (`requiresChecks`, rulesets or classic protection), read its state, head, checks, failing checks with their links, conflicts, and a branch behind a base that requires up-to-date branches (`mergeStateStatus` `BEHIND`, `ship-behind`) (`refreshShip`, `checkState`), delete the branch on merge. `shipNeedsFix` says when full auto starts a fix round (a failing check or a conflict on the commit Factory pushed); `failedCheckLogs` reads the failed steps' log tail with `gh run view --log-failed`. `readReviewThreads` reads unresolved review threads with `gh api graphql` and keeps only current threads whose first comment is from a non-bot OWNER, MEMBER, or COLLABORATOR. `gh` and network `git` are injectable |
| `harness.ts` | 675 | Harness library and the contrastive edit step (see [Harness library](#harness-library)) |
| `monitor.ts` | 478 | Read models for the API and Console: run health and stuck detection (log time plus run activity), epic summaries, issue view, approvals to show, and `collectCapacity` (slots with the run holding each, the `maxAttempts`, `maxMergeAttempts`, and `ship.fixAttempts` limits, epics running or stopped, whether `factory daemon` is alive from `daemon.pid`) |
| `activity.ts` | 326 | Live run activity: folds the run stream and OpenCode host events into `runs/<run>.activity.json` and `runs/<run>.host.json`, a throttled writer, the merged view, and its one-line description |
| `web.ts` | 472 | `factory serve` / `createApiServer`: the read-only `/api/v1` JSON and SSE API for the Factory Console, with one shared poller for its stream. Loopback HTTP and SSE, a token (in memory, or kept in `--token-file`), Host checks, `nosniff` and same-origin headers, at most 64 open streams (`MAX_STREAMS`, 503 past it), port fallback from 4477, WSL support. No HTML pages: `/` names the Console, and the old board routes answer 404 or 405. One `tailLog` serves run logs and epic logs |
| `api.ts` | 283 | The `/api/v1` contract, exported as `opencode-factory/api`: `API_VERSION`, response and event types, the pure snapshot diff (`diffApi`), and the 500-event ring buffer (`EventBuffer`). No side effects at import |
| `stats.ts` | 373 | `factory stats`: pure aggregation (`computeStats`) over a time range of run records, events, and approvals. Runs by result (interrupted and transient win over the result; no-outcome splits into failed, a timeout or error exit, and no outcome, a clean exit), nearest-rank duration p50 and p90, cost, tokens, tool error rate, attempts per issue (interrupted and transient runs do not count), rework (review moved back to building), lead time (first event to last move to done), human wait (approval requested to decided, overall and per approval gate with median, p90, and per day), cost per day and phase, and issues per phase per day. Groups by phase or UTC day; a range is capped at 366 days. `parseSince`, `readStats`, `formatStats` |
| `trace.ts` | 224 | The run trace: parses `runs/<run>.events.jsonl` (model steps, tool calls with their times, errors) into spans with tokens, cost, and short text previews, adds the run's current permission wait and provider retry from its activity, and caps the count (`MAX_SPANS` 500), each preview (`PREVIEW_CHARS` 400), and the bytes read (`MAX_TRACE_BYTES`). `readRunTrace` answers undefined for an unknown run |
| `holdout.ts` | 84 | Holdout checks. `resolveHoldout` resolves `holdout.path` against the toplevel (following symlinks) and refuses a path inside the repository or the worktree root, or one that contains them; substitutes `{holdout}`; returns `FACTORY_HOLDOUT` for the holdout process only. `holdoutFailureCount`, `holdoutFinding` (the only failure text a child sees: "holdout checks failed (N)"), `holdoutLogTail` (20 lines, auto log only), and `holdoutReach` (used by `runPhase`: refuses a phase whose workdir is in the holdout or has a tracked symlink into it) |
| `channel.ts` | 253 | The per-run state channel: `startRunChannel` serves HTTP on a private Unix socket (a named pipe on Windows) with a per-run bearer token, and `channelRequest` is the client. Endpoints `POST /v1/report`, `submit-plan`, `verdict`, `repro`, `fix`, `activity`, each bound to the run's issue, phase, and role, calling the same core functions the CLI calls. `runPhase` starts it and passes `FACTORY_CHANNEL` and `FACTORY_CHANNEL_TOKEN` |
| `run-env.ts` | 35 | `phaseEnvironment(env, policy, passNames)`: the environment a phase run inherits. `scrub` (default) drops a deny list of credential names and patterns and keeps model keys; `allowlist` keeps a base set. `runner.env` names always pass, except `FACTORY_HOLDOUT` and `FACTORY_APPROVER*`, which a run never inherits. `runPhase` logs the removed names (never values) to the run log. Shipping (`gh`) runs in Factory's own process and is not scrubbed |
| `runner.ts` | 608 | Builds the phase prompt (inlines the primary station skill, quotes issue text as untrusted; tools for the OpenCode session runner, `factory` commands otherwise), maps phases to `factory-run-<phase>` agents (`PHASE_AGENTS`), spawns the runner, locks issues, records runs with the OpenCode session and `usage` (steps, tool calls, tokens, cost). A run that ends without an outcome records the session's own error (from the run stream or host events) as `error` and in the `no-outcome` reason; `factory status` and the `factory auto` log show it. Transient no-outcome runs (`TRANSIENT_ERROR`: a locked database, the network, provider limits; never a timeout) are flagged `transient` and count toward `maxAttempts` only past `TRANSIENT_ALLOWANCE` (3) per phase entry; `retryDelay` waits 30 s doubling to 10 minutes after them. The active record keeps the runner's PID (`childPid`); `recoverOrphanRuns` records a run whose owner died (`interrupted`, with the outcome it reported if any) and kills its runner's process group only when `isRunnerOf` confirms the PID is still that runner (Linux: `FACTORY_RUN=<run>` in `/proc/<pid>/environ`; elsewhere: started within 6 hours), so a reused PID is never killed. `runPhase` calls it first |
| `tamper.ts` | 108 | Snapshot of approvals, receipts, and log prefixes before a phase run, the comparison after it against the write ledger (`writes.jsonl`), the approver directory's file names and hashes (any change is tampering, no ledger exemption), and the restore of `approvals.json`. Run results are `moved`, `pending-approval`, `no-outcome`, and `tampered`; a tampered run ignores its outcome and holds the issue for a person |
| `approver.ts` | 85 | `approverDir(env)` (`FACTORY_APPROVER_DIR`, else `$XDG_CONFIG_HOME/opencode-factory/approver`, `%APPDATA%` on Windows), `ensureApproverDir` (0700), `checkApproverDir` (refuses a symlink, a path inside a checkout, a Git work tree, or the worktree root, or group or world write), `approverFiles` and `approverFingerprint` (names and hashes, never contents). `factory serve` warns on an unsafe directory and pins the fingerprint for approvals (of-r1t.2) |
| `chain.ts` | 150 | Hash chain for `events.jsonl` and `runs.jsonl`: `appendChained` (a `<log>.lock` O_EXCL lock with stale takeover, held only for the tail read and the append; the last line is read from the file's tail in 64 KiB blocks), pure `verifyChain(text)` (`ok`, `broken` with the first bad line, `unchained`), and `auditFile` (cached by size and mtime) |
| `session-log.ts` | 101 | Parses `opencode run --format json`: a readable `runs/<run>.log`, raw `runs/<run>.events.jsonl`, and the session ID |
| `board.ts` | 298 | Phase machine and outcomes (see [Board](#board)), plan check, review verdict parsing, approval decisions. A pending approval for an `injection-suspect` issue starts with `INJECTION SUSPECT (flags)` so `factory approvals` shows it |
| `stations.ts` | 223 | `repro` and `fix` stations. Run only the committed `test` command; write receipts |
| `intake.ts` | 206 | Claim a ready Beads issue, recheck its blockers (release the claim if blocked), write `intake/<issue>.md` from sanitized text, label it `factory:triage`. A flagged issue also gets an `Injection suspect` packet heading, the Beads label `injection-suspect`, and an `injection-suspect` event |
| `untrusted.ts` | 74 | Pure helpers for issue text. `sanitizeIssueText` strips zero-width, bidi, and control characters, HTML comments, and `<details>` bodies (keeps the summary) and returns counts of what it removed. `injectionFlags` and `issueInjectionFlags` return pattern flags (`names-factory-tool`, `override-instructions`, `asks-for-secrets`, `pipes-url-to-shell`, `links-raw-script`). Used by `runner.ts` (phase prompts), `intake.ts`, `board.ts` (the approval text), and `auto/schedule.ts` (plan files and the hold) |
| `beads.ts` | 353 | `bd` wrapper with a cross-process lock (`.git/factory/beads.lock`). A dead holder's lock is taken over by rename (`takeOverStaleLock`, so two processes cannot both take it), and a release removes only this process's own lock. Writes run synchronously under the lock; `runBeadsRead` and the `*Async` reads (`show`, `children`, `ready`, `swarm validate`) spawn without blocking, and `realAutoBeads` uses them. `createBeadsChild` creates a task under a parent (`bd create --parent`) for ship fix rounds. `readBeadsIssuesAsync` reads many issues with one `bd list --all --id` (about 0.5 s for 50 issues, where `bd show` costs about 0.35 s an issue); the board uses it. `cachedBeadsShow` shares a call still in flight and keeps an answer for its TTL after it arrives. `beadsVersionWarning` checks the minimum tested `bd` (1.3.0) for `check-host` and `factory init`. A failed call keeps the generic message and appends its cause (`beadsFailureCause`: timeout, missing `bd`, or exit code and the first stderr lines). Blocking calls time out at 30 s; non-blocking reads wait 120 s, because the embedded store answers one process at a time and reads queue behind other Factory processes. When the board's one bulk read fails, `collectBoard` reports a single `beads` problem instead of one per card |
| `worktree.ts` | 158 | Git worktree, branch, and merge helpers. Claim globs, test-file detection |
| `config.ts` | 166 | `factory.json` schema (zod), read from HEAD. `.opencode/factory.json` is the legacy location. `uncommittedConfigNote` warns when the working tree's copy differs; `factory status`, `factory auto-status`, the `factory auto` log, and `factory_auto` append it. Runner presets: `opencode` is the session runner (`host: 'opencode'`); a `{ command }` runner is `host: 'cli'` |
| `daemon.ts` | 203 | `factory daemon`: runs working phases, skips issues waiting for approval or owned by an automation, respects `maxAttempts`, and starts a run only when a machine run slot is free. A running daemon keeps `.git/factory/daemon.pid`. Each pass records orphaned runs and skips a phase still inside its transient retry delay |
| `slots.ts` | 170 | Machine-wide run slots: `<n>.lock` files under `$XDG_STATE_HOME/opencode-factory/run-slots` (`FACTORY_SLOTS_DIR`), limit `maxRuns` from `factory.json` (default 2), or `FACTORY_MAX_RUNS` to override it on one machine. A process uses slots 1 to its own limit. Every phase run holds one; `runPhase` takes it unless the caller passes `runSlot: 'held'`. A dead holder's slot is taken over. `slotUsage` reads the pool without changing it: live holders against the limit, and stale lock files apart |
| `types.ts` | 138 | Shared types |
| `process.ts`, `approvals.ts`, `json.ts`, `state.ts`, `git.ts` | small | Process groups (`spawnGroup` settles `KILL_GRACE_MS` after a kill even if an escaped grandchild holds its pipes), the approvals store, atomic JSON (unique temporary name, removed on failure) and JSONL, event log path (the common Git directory is resolved once per directory per process; `readJsonLinesCached` reparses only on an mtime or size change), git calls |

## OpenCode adapters (`src/opencode/`, about 1,000 lines)

Each adapter turns a core function into an OpenCode tool, command, or hook. None holds board logic.

| Module | Lines | Role |
|---|---|---|
| `host.ts` | 162 | `HostContext`, the hand-rolled subset of the OpenCode plugin context the adapters use. Tests pass fakes of it |
| `harness.ts` | 154 | `factory_library_*` and `factory_harness_*` tools |
| `board.ts` | 141 | `factory_report_outcome` and `factory_record_review_verdict`. In a headless run they act only on `FACTORY_ISSUE` and record the OpenCode session as `hostSession` |
| `limits.ts` | 132 | Child session limits (4 active, 2 researchers, 3 workers) |
| `triage.ts` | 91 | `/factory-triage` command and the `factory-triage` agent |
| `stations.ts` | 295 | `/factory-repro` and `/factory-fix`. The fix station re-proves the final change in a temporary worktree and records `reproof` in the fix receipt |
| `auto.ts` | 66 | `factory_auto` |
| `tool.ts` | 65 | `addFactoryTool`: registers a tool with its allowed agents and an `authorize` step that runs before the handler |
| `intake.ts` | 60 | `/factory-intake` |
| `activity.ts` | 63 | In a headless run (`FACTORY_RUN`), subscribes to the run server's events through `ctx.event.subscribe` and keeps `runs/<run>.host.json` current. Does nothing outside a run or on a host without `event` |

### `factory.json` settings and defaults

`test` (argv with `{test}`), `setup`, `timeoutSeconds` 600, `env` [], `runner` (`"opencode"` preset or `{ command, stdin, env }`), `concurrency` 1 (max 8), `maxAttempts` 2, `phaseTimeoutSeconds` 3600, `runEnv` `"scrub"` (or `"allowlist"`; what a phase run inherits, see `run-env.ts`), `integrate`, `holdout` (`{ command, path }`; see `holdout.ts`; `mergeChild` and `syncWithBase` run it after `integrate`; a failure goes back like a failing `integrate` with only the failure count; `startEpic` refuses a path inside the repository), `autoConcurrency` 3, `maxRuns` 2 (max 64; agents at once across every Factory process on the machine, `FACTORY_MAX_RUNS` overrides), `maxMergeAttempts` 2, `guardedPaths` (defaults: lockfiles, `.github/**`, migrations, `auth/**`, `factory.json`, `.opencode/**`), `hardGuardedPaths` (defaults `.github/workflows/**`, `.github/actions/**`, `factory.json`, `.opencode/**`, `.beads/**`; a project's list extends them and `"!<pattern>"` removes one; always holds for a person, even under `autoApprove`; `mergeChild` records the released blob ids in `AutoState.hardReleased`, and `shipEpic` refuses to push when the epic's diff against the fetched base, else the start commit, has a hard-guard file whose content is not in that record), `stuckMinutes` 20, `autoApprove` false, `ship` (off when absent; `pr` `ready`, `autoMerge` false, `remote` `origin`, `deleteBranch` true, `requireChecks` true, `watchMinutes` 60, `fixAttempts` 2; a draft cannot auto-merge).

These settings are edited in `factory.json` in the checkout and committed: Factory reads only HEAD, so HEAD stays the only source.

### Board

`intake` (resting) → `triage` → `planning` → `building` → `review` → `done` or `canceled`. Moves that need a person: intake to planning, plan approved, review approved, done, and cancel. Labels from before the rename (`plan`, `build`) are read as the new names. A run that ends without `factory report`, `submit-plan`, or `verdict` is recorded as `no-outcome`.

### Harness library

Lives in `.factory/library/<domain>/`, kept out of git through the exclude list. Domains: `bug-with-test`, `known-home`, `unknown-cause`, `workflow`. The loop is propose (invariant or domain scope, index 1 or 2), then probe (expected versus observed, plus `delivered`), then compose (a person approves). Since `d24f0fc`, adopted from Harness²:

- An adoption needs an edit row for each kept component, with a verdict.
- At least one kept row must be `helped`, and no kept row may be `hurt`.
- A probe that delivered nothing cannot be kept.
- Lessons carry an optional `confidence`.
- Reuse records an outcome, and the index flags entries that hurt at least as often as they helped.
- An entry with at least 3 recorded outcomes that hurt at least as often as it helped is suspended. The index lists it under `## Suspended`, `readLibraryIndex` leaves that section out of the text agents load (`factory library` shows it), and a later helped outcome that tips the balance resumes it.
- `factory library-forget <domain> <entry> --reason <text>` (`forgetEntry`, CLI only, refused inside a phase run) moves the entry to `.retired/<entry>` and logs the reason, date, and person in `.retired/RETIRED.md`.

### State on disk

- `.git/factory/` (resolved through the common Git directory, so linked worktrees share it): `events.jsonl`, `approvals.json`, `runs.jsonl`, `runs/<run>.log`, `runs/<run>.events.jsonl`, `runs/<run>.activity.json`, and `runs/<run>.host.json` (session runner) and prompts, `receipts/<issue>.repro.json` and `<issue>.fix.json`, `events.jsonl` and `runs.jsonl` lines carry `prev` (SHA-256 of the previous line; `genesis` after none or an unchained line) and take a `<log>.lock` while appended, `writes.jsonl` (the write ledger: each Factory write of `approvals.json` or a receipt, with the hash it left; see `tamper.ts`), `beads.lock`, and `auto/<epic>.json`, `.lock`, `.log`, `.releases`, `.stop`, and `daemon.pid` while `factory daemon` runs.
- In the checkout, all excluded from git: `intake/<issue>.md` (packets), `.factory/plans/<issue>.md`, `.factory/library/`, `.factory/candidates/`.
- Epic automation worktrees live beside the checkout in `<repo>-factory/`, on branches `factory-work/<issue>`, and merge into `factory/<epic>`.

### Approvals

A move marked `approve` becomes a pending approval. A person decides it with `factory approve` or `factory reject` at an interactive terminal. In OpenCode the `factory_approve` permission asks the user. A headless run (`FACTORY_RUN` set) records the approval as pending instead of prompting. Inside a run, `factory` refuses to act on any other issue, start runs, intake, the daemon, or the API server, or approve anything. With `autoApprove`, epic automation decides the approvals for the children it owns.

## Interfaces

- **CLI commands:** `init`, `intake`, `run`, `audit`, `report`, `submit-plan`, `verdict`, `repro`, `fix`, `library`, `library-forget`, `library-reuse`, `harness-propose`, `harness-probe`, `harness-compose`, `lesson`, `harness-approve`, `auto-plan`, `auto` (build, merge, ship, `--release`, resume), `auto-status`, `status`, `stats`, `approvals`, `approve`, `reject`, `daemon`, `serve`.
- **Web API (`factory serve`, v1, read-only JSON, `cache-control: no-store`):** `GET /api/v1/health` (with `audit: { events, runs }`, the chain status of the two logs, cached by size and mtime), `board`, `runs/active`, `runs?issue=&limit=` (default 50, max 500, newest first), `runs/{id}/log` (text, or the tail as SSE with `Accept: text/event-stream`), `runs/{id}/trace` (the run's steps and tool calls as spans, `RunTraceResponse`; 404 for a run with no events file and no log), `epics/{id}/log` (the tail of the epic's `factory auto` log, text or SSE like a run log; 404 without a log), `stats?since=&by=phase|day` (`StatsResponse`; `since` is `7d`, `24h`, or an ISO time; 400 for a bad `since` or `by`), `capacity` (run slots used and the limit with each holder's run, `limits` of `maxAttempts`, `maxMergeAttempts`, and `ship.fixAttempts`, epics running or stopped, daemon alive; `CapacityResponse`), `epics`, `epics/{id}`, `issues/{id}`, `events?since=&issue=&limit=`, and `stream`. The token is `Authorization: Bearer <token>` or `?token=`. Errors are `{ "error": string }` with status 400, 403, 404, or 500. `factory serve --token-file <path>` keeps the token in a file (mode 0600) across restarts. The built-in board pages and the older `/api/board`, `/api/stream`, and `/api/log` routes are removed; the Console is the board.
- **Web API stream (`/api/v1/stream`):** SSE with an integer `id` that rises per server process, an `event` name, and JSON `data`. Events: `phase.moved`, `approval.requested`, `approval.decided`, `run.started`, `run.ended`, `run.activity`, `run.stuck`, `run.permission` (a permission request appeared or changed), `run.retry` (a provider retry began or moved to its next attempt), `epic.child`, `epic.ship`, `resync`. One poller per server diffs a snapshot when `stateSignature()` moves (and while any run is active), keeps the last 500 events, and replays them after `Last-Event-ID` (or `?lastEventId=`). An id that fell out of the buffer, or came from another process, gets `resync`. Keep-alive comment every 16 seconds. The Factory Console listens to it.
- **State channel (inside a phase run):** `FACTORY_CHANNEL` (socket path) and `FACTORY_CHANNEL_TOKEN` are set by `runPhase`. The CLI (`report`, `submit-plan`, `verdict`, `repro`, `fix`) and the plugin tools (`factory_report_outcome`, `submit_plan`, `factory_record_review_verdict`, `/factory-repro`, `/factory-fix`, and the host activity watcher) send through it when set and write directly when not. `POST /v1/<name>` with `authorization: Bearer <token>`: 401 wrong token, 403 another issue or a phase that may not use the endpoint (`report` any phase, `submit-plan` planning, `verdict` review, `repro` and `fix` planning and building), 404 unknown endpoint (there is no approve), 405 not POST, 413 over 1 MiB. Repro and fix tests run in the parent, in the run's checkout.
- **OpenCode tools:** `factory_report_outcome`, `factory_record_review_verdict`, `factory_auto`, `factory_library_read`, `factory_library_retain`, `factory_library_reuse`, `factory_harness_propose`, `factory_harness_probe`, `factory_harness_compose`. The permission action `factory_approve` gates approvals.
- **OpenCode slash commands registered by the plugin:** `/factory-intake`, `/factory-triage` (it also registers the `factory-triage` agent), `/factory-repro`, `/factory-fix`. The rest of the commands are copied files under `opencode-workflow/opencode/command/` and `pstack/opencode/command/`.
- **Model setup:** `/setup-factory` writes `~/.pstack/models.conf` (a role map) and OpenCode V2 `agents.<id>.model`. It asks the user before choosing models. `opencode-workflow/opencode-model-routing.example.jsonc` shows the shape.
- **Runtime limits** (`src/opencode/limits.ts`): at most 4 active child sessions, of which at most 2 researchers and 3 workers.
- **Bundle selection:** the plugin option `plugins: ["pstack" | "thermos" | "opencode-workflow"]`. The Factory tools register only when `opencode-workflow` is included.

## Tests

Run by `npm test` (compiles first) through `scripts/run-tests.mjs`. Tests import `dist/`, not `src/`. `run-tests.mjs` gives the tests their own run-slot pool (`FACTORY_SLOTS_DIR` in a temporary folder, `FACTORY_MAX_RUNS=64`), so they never wait for agents running on the machine.

| File | Tests | Covers |
|---|---|---|
| `install.test.mjs` | 17 | Installer, ownership, config merge, the no-build-script rule |
| `factory-auto.test.mjs` | 52 | Epic automation, merge queue, holds, scoped releases, resume after a held child is approved, retried Beads failures (startup and during a run), blocked epics, integrate without setup and exit 127, worktree recovery, full auto, shipping with a fake `gh` and a local bare remote, full-auto fix rounds for a failing check, a conflict, and a base merge that fails `integrate`, and their limit, base sync before the push and after a pull request falls behind, a local conflict found before GitHub sees it, unified `factory auto` resume, two epics sharing the run-slot pool, hard guards under `autoApprove`, ship refusing an unreleased hard-guard diff, a child that adds a skipped test holding as `weakens tests`, a failing holdout holding a merge with no holdout text in events, Beads, or state, and an in-repository holdout path stopping the plan |
| `factory-test-guard.test.mjs` | 5 | The four test-guard rules, a positive and a negative diff each (rules 1 and 2 per language), and several files in one diff |
| `factory-board.test.mjs` | 18 | Board moves, approvals, verdicts |
| `skill-routing.test.mjs` | 13 | Skill and agent text invariants. Every shipped subagent denies `subagent`. Each phase agent's permission profile |
| `factory-config.test.mjs` | 4 | Uncommitted `factory.json` edits are flagged and the committed copy still wins; a never-committed factory file is flagged; `hardGuardedPaths` defaults, extension, and `"!"` removal; `holdout` path rules, `{holdout}` substitution, the symlink reach check, and `FACTORY_HOLDOUT` kept out of phase environments |
| `factory-stats.test.mjs` | 13 | Stats over fixed runs, events, and approvals: result split, percentiles, cost and tokens, day grouping, attempts, rework, lead time, human wait, wait per approval gate, the cost matrix by day and phase, flow, `parseSince` and the range cap, the text report, `factory stats` |
| `factory-trace.test.mjs` | 5 | The run trace: spans from a recorded events file, repeated tool calls, running spans, the span and preview caps, permission and retry from activity, unknown runs |
| `factory-api.test.mjs` | 8 | The `/api/v1` routes (including the run trace, capacity, and epic log) and auth, the snapshot diff (including `run.permission` and `run.retry`), the event ring buffer, stream replay and resync, `--token-file` |
| `factory-activity.test.mjs` | 8 | Run activity from the stream and host events, the throttled writer, the plugin watcher, stuck rules with activity |
| `factory-session-runner.test.mjs` | 7 | Session runner preset, tool prompt, phase-agent reporting, headless attribution and issue guard, event log parsing |
| `factory-intake.test.mjs` | 12 | Intake and claims; a flagged issue gets the label, event, and packet heading, a clean one gets none |
| `factory-untrusted.test.mjs` | 13 | Each sanitize rule and each flag rule (positive and negative), flags through hidden text, the phase prompt note, the approval text for an injection-suspect issue |
| `factory-limits.test.mjs` | 9 | Child session limits |
| `factory-e2e.test.mjs` | 11 | CLI flows end to end, with fake Beads and runner |
| `factory-slots.test.mjs` | 7 | Run-slot pool: limit, stale holders, `maxRuns` and its environment override, daemon gating, `slotUsage` with a stale holder, `collectCapacity`, the daemon pid file |
| `factory-harness.test.mjs` | 10 | Harness library core (suspension, forget) and OpenCode tools |
| `factory-harness-cli.test.mjs` | 7 | The compiled CLI against a temporary repository: `harness-propose`, `harness-probe` (`--no-outcome`), `harness-compose` (`--edit` parsing and the Harness² rules), `harness-approve` refusal without a terminal, `lesson`, `library` (suspended entries), `library-forget`, `library-reuse`, each with an error case |
| `factory-repro.test.mjs` | 10 | Repro and fix stations, receipts, the fix re-proof (real fix, a test that passes without the source change is `unproven`, test-only change skipped) |
| `factory-humanless.test.mjs` | 8 | Full auto without a person: transient attempt counting and retry delay, the passing-failure filter, orphaned run recovery (record once, kill the runner group only when `isRunnerOf` confirms it), transient runs riding past `maxAttempts`, and a self-clearing hold |
| `factory-audit.test.mjs` | 4 | Hash chain: `factory audit` names an edited middle line and exits 1, an unchained legacy log then chains from genesis, a long last line and a torn tail, and four processes appending in parallel keep a valid chain |
| `factory-channel.test.mjs` | 4 | State channel: an honest run reports through the channel, the CLI inside a run reports through it, a wrong token, another issue, a wrong phase, no approve endpoint and bad bodies are refused with no state moved, the socket is removed after the run, oversize body |
| `factory-hardening.test.mjs` | 11 | Process kill grace, fail-closed headless guards (plugin and CLI), Beads lock takeover and release, `.factory` symlink refusal, atomic JSON cleanup, API headers and malformed paths, and tamper detection (forged approvals, truncated log or forged receipt, an honest run passes), and the approver directory (location, unsafe-directory refusals, a file added during a run) |
| `bench-analyze.test.mjs` | 6 | Benchmark report builder |
| `collect-board-perf.test.mjs` | 5 | Parallel board collect, Beads show cache, events log cache, state root and runs log caches, read-only async `bd` |
| `check-host.test.mjs` | 9 | Local host inspection, `plugin.use` policy matching, Beads version, `integrate` without `setup` note |
| `factory-triage.test.mjs`, `verify-replay.test.mjs` | 2 each | Triage session, verify and replay |
| `opencode-smoke.test.mjs` | 2 | Real OpenCode 2.4.4+ host with a fake model (opt-in: `FACTORY_TEST_OPENCODE=1`): plugin load and injection, then `factory run` through phase sessions with real `bd`, checking denied edits and both run activity files. CI job `opencode-host` |
| `init-repo.test.mjs`, `beads-integration.test.mjs` | 1, 2 | Repo init (the Beads file also covers the claim race). Real `bd` (opt-in: `FACTORY_TEST_BEADS=1`) |

## History in one screen

- **2026-08-27:** started as an agent plugin marketplace with pstack and thermos, for Claude Code and OpenCode.
- **2026-09:** made OpenCode-only, with a configurable workflow and its injection.
- **2026-10 to 11:** opt-in Beads tracking, placement and routing skill work, cuts to always-on text.
- **2026-12-04:** renamed to opencode-factory. Factory path from an issue to a proven fix, local Beads intake, `/init`.
- **v0.3.1 and v0.4.0 (12-07):** hardened stations, installed assets preserved by ownership records.
- **v0.5.0 (12-08):** standalone `factory` command, phase board, daemon, web board (`src/cli/`, `board.ts`, `daemon.ts`, `web.ts` first appear). v0.5.1 fixed install from GitHub by committing `dist/`. `CHANGELOG.md` starts at 0.5.1.
- **v0.6.0 and v0.6.1 (12-09):** removed the `deep` agent, kept dispatch one hop deep, one route per task, standalone briefs.
- **v0.7 (12-15):** fewer Factory round trips, small known-home changes made by Factory itself, plus the task benchmark.
- **v0.8.0 to v0.8.3 (12-15 to 12-17):** one review round, review only when risky, the harness library (0.8.2), `Plugin.define` V2 entry, CI, faster warm loads.
- **v0.9.0 (12-18):** epic automation, live web board, full auto, WSL reachability.
- **v0.9.1 (12-19):** full-auto gap fixes (stale holds, closed children, board approvals).
- **v0.15.0 (12-20):** `factory stats` and `GET /api/v1/stats`, run trace, capacity, and epic log APIs, and `run.permission` and `run.retry` stream events. The Factory Console is redesigned around six destinations (Now, Flow, Runs, Ship, Insights, Activity) with header navigation, a command palette, status bar, Running table, cumulative flow chart, opt-in notifications, and a Playwright smoke test against a mock factory server. A `factory auto` started by the plugin runs the CLI on node.
- **v0.10.0 (12-19):** Harness² evidence rules in the harness library (`d24f0fc`). Host compatibility for OpenCode 2.5 to 2.6: `plugin.use` policy check, Beads version check, subagent spawn-deny test, and the real-host smoke test. The OpenCode session runner: hidden phase agents with enforced permissions, tool-based outcomes, JSON event logs, and the `opencode-host` CI job. Live run activity from the run stream and from host events inside the run. A versioned read-only web API under `/api/v1` with a typed SSE stream, `opencode-factory/api` types, and `factory serve --token-file`. The Factory Console, a read-only Next.js monitoring app in the `console/` workspace.
- **v0.14.2 (12-19):** Shipping keeps epic pull requests mergeable: the latest base is merged into the epic branch before every push and when GitHub reports the pull request behind or conflicting, gated on `integrate`; only a real conflict or failing combined check needs a fix round. With `requireChecks` off, an unprotected base is merged directly; a refused auto-merge still records conflicts and failing checks.
- **v0.14.1 (12-19):** Shipping fixes: a pull request merged by a person is recorded as merged after its branch is gone, and its epic closes; with `requireChecks` off, a clean pull request is merged directly.
- **v0.14.0 (12-19):** Full auto without a person: transient run failures retry with backoff, orphaned runs are recorded, passing-failure holds clear themselves, and an `autoApprove` epic's pull request fixes its own failing checks and conflicts (`ship.fixAttempts`). Hardening: fail-closed headless guards, kill grace for hung processes, an atomic Beads lock takeover, `.factory` symlink refusal, and web server header and body limits.
- **v0.13.2 (12-19):** CI fix: the `opencode-host` job allows and, if needed, reruns the `@beads/bd` postinstall so the Beads binary is always installed.
- **v0.13.1 (12-19):** Epic automation fixes: resume after a held child is approved, guard releases scoped to the held commit, retried Beads failures, worktree and phase-label recovery.
- **v0.13.0 (12-19):** Machine-wide run slots (`maxRuns` in `factory.json`, default 2) shared by `factory run`, the daemon, and every `factory auto`. Non-blocking Beads reads and cached state paths in the epic scheduler. `factory auto-ship` and `factory auto-release` removed.
- **v0.12.0 (12-19):** Faster board collection (parallel Beads reads, short-lived show cache, cached `events.jsonl` reads). Production console and `opencode:sync` for local OpenCode clones.
- **v0.11.0 (12-19):** Epic shipping through `gh` (`ship` in `factory.json`, `epic.ship` on the API stream). One `factory auto` command for build, merge, ship, held-child release, and resume; aliases kept for scripts.

## Known gaps and open risks

- **Injection detection is pattern-based and bypassable.** `injectionFlags` raises a flag for a person to read; it is not a boundary. Paraphrase, other languages, encodings, or text split across fields get past it, and an issue that documents `factory approve` or `curl | sh` is flagged falsely. Sanitizing removes hidden text from issue titles and descriptions only. Other untrusted text still reaches prompts unsanitized: the review prompt, CI logs and check names in ship fix children (`auto/ship-watch.ts`), and Beads comments. Review comments in ship fix children are sanitized and quoted as untrusted. A flagged child under `autoApprove` holds (`injection suspect:`), and a person's `--release` is remembered for that child.

- **The holdout is hidden by location, not by a sandbox.** The `factory-run-*` profiles are static files and cannot name a per-project path, so they carry no holdout rule. Instead `runPhase` refuses to start when the workdir is inside the holdout or a tracked symlink resolves into it, and no phase run inherits `FACTORY_HOLDOUT`. The agent's shell can still read an absolute path outside the repository (`cat ../myrepo-holdout/...`) until the sandbox lands (of-gci). Factory never puts the holdout source in a prompt, event, hold, or Beads; the output tail of a failing run is in the auto log, which an agent that reads outside the repository could also read.

- **The state channel makes direct writes unnecessary but does not forbid them.** A run with `FACTORY_CHANNEL` reports and runs its repro and fix tests through Factory's own process, but until the sandbox hides `.git/factory` (of-gci.2) an agent can still write the files itself, so the weakness below stands. If the socket cannot start, the run logs it and falls back to direct writes. On Windows the channel is a named pipe and is untested.
- **The tamper check catches a direct edit, not a determined agent.** The write ledger (`.git/factory/writes.jsonl`) is a plain file the agent can also write, so an agent that edits approvals and forges a matching ledger line passes. The check also cannot undo a truncated log, and it restores `approvals.json` from the pre-run snapshot, which drops a pending entry the run legitimately added. The four `factory-run-*` profiles deny edits to `.git/*` and `.factory/*`, but their shell is not sandboxed. The sandbox epic (of-cht) is the real boundary. `factory approve` still refuses only on `FACTORY_RUN` or a missing TTY; the process-tree check from of-cht.2 is not built.

- **The log hash chain detects edits, not a determined writer.** Anyone who can write `events.jsonl` or `runs.jsonl` can rewrite every line after an edit and recompute the chain. An edit to the last line, or truncation of the tail, is not detected until another line follows. A log written before the chain is `unchained` until new lines are added. Nothing in the console shows a broken chain yet (the API carries it).
- **Shipping is tested only with a fake `gh`.** Push and branch delete run against a local bare remote; the PR, auto-merge, and protection calls are scripted. Under `autoApprove`, a failing check or a conflict starts a fix round; without it, the pull request waits for a person. Fix rounds read only GitHub Actions logs (other CI gives the fix only check names and links). The watch loop follows only a pull request with auto-merge on, so one without auto-merge is read once per `factory auto`. A flaky check spends a round. Review threads are read through `gh api graphql` (first 50 threads, first comment only); only the fake `gh` has tested it, and a thread whose first comment is from a person without write access is never acted on even when a collaborator replied. Single issues do not ship yet; they build in the main checkout. `check-host` does not check for `gh`.
- **The approver directory is guarded by name, not by a barrier.** The four `factory-run-*` profiles deny `*opencode-factory/approver*`, which covers the default location only; a custom `FACTORY_APPROVER_DIR` is not covered. The rule is a glob, and it is not confirmed whether OpenCode matches absolute or relative paths or expands `~`, so a leading `*` is used. A shell can still read the directory. The tamper check and `factory serve`'s pinned fingerprint only detect a change. The sandbox (of-gci) is the barrier. `factory serve` warns on an unsafe directory but approvals do not exist yet (of-r1t.2).
- **The console is read-only.** It shows approvals but cannot decide them. Actions and the OpenCode bridge are console phase 2 (see the roadmap). The console's own checks run in the `console` CI job: `npm run console:check` (format, lint, stylelint, types, unit tests) and `npm run console:build`. Run them from the repository root. The Playwright smoke test (`npm run test:e2e` in `console/`) runs against `console/e2e/mock-factory-server.mjs`. The `console` CI job runs it after the build (Chromium installed with `--with-deps`, report uploaded on failure).
- **Real-host tests use a fake model.** `opencode-smoke.test.mjs` runs in the `opencode-host` CI job (OpenCode 2.6.4, Beads 1.3.4) and locally with `FACTORY_TEST_OPENCODE=1`. It proves loading, injection, phase sessions, tool calls, and edit denials, not model judgment. The load test finds Factory tools in the Code Mode catalog, whose text format changed between 2.4 and 2.6.
- **Phase permissions are not an OS sandbox.** The building agent's shell runs any command. `runEnv` keeps credentials out of its environment, but model provider keys stay and files it can read (such as `~/.ssh`) are not hidden. Triage, planning, and review get only read-only `git` shell patterns, which deny shell metacharacters. A `{ command }` runner has no phase limits.
- **Intake rechecks after claiming, but the ready check is still a separate read.** The claim is atomic (`bd update --claim`); Factory then re-reads the issue's blocking dependencies and releases the claim if one is open. Only Factory's own interrupted triage claim is resumed automatically. `factory auto` epic children have no building readiness check yet (the check lives in `runPhase`, which they also use, but their claim path is in `auto.ts` and is not rechecked).
- **Retiring a library entry is CLI only.** `factory library-forget` has no OpenCode tool. A retired entry cannot be restored by a command; move it back from `.retired/` by hand.
- **Per-task model roles in `models.conf`** work only on hosts with per-Task model selection. On V2, calls through the same named wrapper share one model.
- **Run activity has been seen only with the fake model.** Retry and permission states are tested with synthetic host events; a real provider retry or an `ask` rule in a phase profile has not been observed. The fake model reports a cost of 0.
- **The benchmark spends tokens** and depends on the local OpenCode config, so CI does not run it.
- **Skill routing replay cases** (`opencode-workflow/SKILL-ROUTING-REPLAYS.md`) are specified but have never run against a model. The asset tests do not stand in for them.

- **Concurrent session runs can hit OpenCode's database lock.** On 2026-12-19, five parallel `opencode run` phases sharing one OpenCode store ended one run with `SQLiteError: database is locked`. Such a run is now transient: it is retried with backoff and does not use up `maxAttempts` until past the allowance of 3. Factory still starts a new session rather than continuing the failed one, and the retry has been tested only with a fake runner.
- **An interrupted `factory auto` loses the run's own end.** The next Factory pass (`factory auto`, the daemon, or `factory run`) records the orphaned run as `interrupted` and kills its runner, so a run that was still working is cut off rather than allowed to report. Nothing restarts automatically until something runs Factory again.
- **Run slots count agents, not load.** The merge queue's `integrate` command and the plugin's own child sessions take no slot. The pool is per user (`$XDG_STATE_HOME`), and a slot whose holder's PID was reused stays busy until that process exits. `factory run` with a full pool fails instead of waiting.

## Improvement candidates

The roadmap and the ranked backlog live in [PROJECT-PROFILE.md](PROJECT-PROFILE.md#improvement-backlog). Put new candidates there, not here.

## Updating this survey

Update this page in the same commit as any change to these:

- module responsibilities, or a new `src/` file
- CLI commands, tools, or `factory.json` settings
- state paths
- test files
- the known gaps
- the roadmap or backlog (update PROJECT-PROFILE.md instead)

Then:

- Bump "Surveyed at" to the new version and commit.
- Move fixed items out of [Known gaps and open risks](#known-gaps-and-open-risks), and add a line to [History](#history-in-one-screen) for each release.

To refresh the numbers:

```bash
wc -l src/*.ts src/*/*.ts | sort -n
```

```bash
cat src/core/*.ts | wc -l; cat src/opencode/*.ts | wc -l
```

```bash
ls pstack/skills | wc -l
```

```bash
grep -c "^test(" scripts/*.test.mjs
```

```bash
npm run check
```
