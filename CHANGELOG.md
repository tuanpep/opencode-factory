# Changelog

## Unreleased

- Fixed: a commit you made on `main` (or any branch outside `factory/`) while an agent was running was rolled back. Factory now leaves it, names the commit the branch had before, and still holds the issue, because it cannot tell who moved the branch.
- Fixed: an agent that committed on its own branch and finished first made a longer-running agent look tampered with, and lost its commit.
- Fixed: two Factory processes could start the same issue when they took over a dead lock together, or when one read the lock before its owner had written to it.
- New `blast-radius` skill and `/blast-radius` command: find what a change could break outside its diff, and prove the fact that makes it safe by running real code.
- `/thermos` and deep reviews report a correctness or security finding as confirmed only after Factory reproduces it. Findings that could not be run are listed as unproven, and security and data-loss risks are never dropped.
- The `real-world-testing` skill and the `review` agent ask for tests that fail when the behavior breaks and still pass when only the internals change.
- The skill and review changes above apply to interactive sessions. The prompts and permissions of unattended phase runs (`factory run`, `factory auto`, `factory over9`, and the daemon) are unchanged.

## 0.21.0

- Experiment, off by default: with `"resumeBuilder": true`, rework on an epic child continues the builder's last OpenCode session. The run record says `resumed`. Changing the setting changes the approved plan.
- Experiment, off by default: with `"reviewChecks": true`, a headless reviewer can run your `test` command on a throwaway copy of the reviewed change to confirm a suspected defect (`factory_probe`, at most 5 per review). Changing the setting changes the approved plan.
- `verify` now also runs before the review of a single issue that ships. A failing change goes back to building without a review; repeated failures hold the issue until `factory release <issue>`.
- Under `autoApprove`, an epic child with no acceptance criteria, no proving test or an open question is now planned before its first build, and a child with no description waits for you instead of being built. The plan preview and `factory over9 --dry-run` name them. A missing `Files:` line alone changes nothing.
- Under `autoApprove`, when a builder or reviewer asks to `replan` an epic child, Factory now runs a planning session with the old plan, the reason and any blockers, approves the new plan, and builds from it. Before, it built again from the same plan. Each child gets one replan; a second request, or a planner that stops for a person, waits for you, and `factory auto <epic> --release <issue>` allows one more. Without `autoApprove`, nothing changes.
- `factory stats` counts the `verify` checks run before review in the chosen range: passed, failed, and the issues that failed. `--json` has them in `checks`.
- New optional `verify` command in `factory.json`. In `factory auto` and `factory over9`, Factory runs it on each child's commit before a review starts. A failing change goes back to building without using a review, and the reviewer sees which commit passed. Without `verify`, nothing changes. Adding it changes the approved plan, so Factory asks you to approve a running epic again unless `autoApprove` is on.
- Fixed: `factory auto` and `factory over9` retried a merge without end when the child issue was already closed and its merge or `integrate` check failed. Each retry ran the check again, and a stop signal could be ignored. Factory now tries such a child once per run, then leaves it waiting for you.
- Shipped agents except `pure` deny `opencode_api`, the permission OpenCode 2.7 adds for scripts that call its own API. Phase agents already denied it.
- This repository's own checks: `npm test -- <file>` runs only that file (it ran every file, so an unrelated failure could pass as a repro), `integrate` no longer runs the suite twice, and the Windows CI jobs no longer hang on a short temporary path. The weekly benchmark shows as skipped until `BENCH_MODEL` is set, and fails when only the key is missing.
- **Breaking:** Factory uses [beads_rust](https://github.com/Dicklesworthstone/beads_rust) (`br` 0.7.6 or later) for local issues instead of the Dolt-based `bd`, which it no longer calls. To move a project: run `bd export -o issues.jsonl`, move the old `.beads/` away, run `br init --prefix <prefix>`, copy the export to `.beads/issues.jsonl`, and run `br sync --import-only`. `bd` gives comments UUIDs and `br` needs integers, so if the export has comments, number each comment `id` first. Commit or ignore `.beads/`. Factory's own writes do not touch the exported `issues.jsonl`; run `br sync --flush-only` before committing it.
- The benchmark grader reads reviewer tool output recorded as a list of text parts, so a completed review is no longer reported missing.

- The `factory` command starts about 20 ms sooner on Node releases with a compile cache. Rerun `npm link` if you linked it from a clone.
- `factory`, `worker`, and `deep` prompts ask for fewer model round trips: batched reads, one job per child, and servers in the background.
- Interactive `factory`, `code`, `deep`, and `worker` sessions also clear old tool results above about 100,000 tokens, in batches. Loaded skills and your answers to questions are kept.
- A plugin load now removes installed files that no bundle ships any more. It removes only files the installer recorded and you have not changed. Narrowing the `plugins` option removes nothing.
- **Removed skills:** `arena`, `automate-me`, `blast-radius`, `bro`, `control-cli`, `control-ui`, `create-verification-skill`, `feature-workflow`, `figure-it-out`, `interrogate`, `loop-on-ci`, `maintain-verification-skill`, `no-comments`, `poteto-mode`, `recall`, `reflect`, `show-me-your-work`, `swarm`, `tdd`, `teach`, `technical-writing`, `continual-learning`, and every `principle-*` skill except `principle-extend-the-existing-home`.
- **Removed agents and commands:** `comments`, `learn`, `/learn`, and `/poteto-mode`. The pstack guide is removed too.
- Old tool results are cleared in batches. Before, every call after about 100,000 tokens changed the middle of the request and broke the provider's prompt cache.
- Removed the `compaction.buffer` default for phase runs. OpenCode ignores it for Claude models, which it compacts near 367,000 tokens.
- `factory stats` shows the cached share of model input and the tool calls per run.
- `factory over9 --dry-run` warns about issues that are too vague to build unattended, and the over9 report lists the merged code to read first.
- Factory reads Linear less often while agents run, and waits when Linear reports its rate limit.
- The building agent stops once its checks pass on the final diff.
- The `factory` agent's first OpenCode request is about 22% smaller (12,244 to 9,518 estimated tokens). Board, epic, and subagent details moved to the `factory-board`, `factory-epic`, and `factory-dispatch` skills, which it loads when needed.
- **Removed:** the OpenCode tools `factory_library_read`, `factory_library_retain`, `factory_library_reuse`, `factory_harness_propose`, `factory_harness_probe`, and `factory_harness_compose`. Use the matching `factory` commands. Factory no longer reads the lesson library before every task.
- `models` in `factory.json` sets an OpenCode model per phase.
- `"review": "risky"` lets epic automation land small, tested, low-risk changes without an independent review. It is off by default and needs `autoApprove`.
- Building and review prompts include the plan file, so the agent does not spend a call reading it.
- Fixed: clearing old tool results could remove results from a large parallel batch before the model had read them.
- Factory can plan in Linear instead of Beads. Commit `"linear": { "project": "<project ID>" }` with a `ship` setting, and set `LINEAR_API_KEY`. Milestones are the epics and their Todo issues are the plan; nothing is copied. Factory moves issues through In Progress and In Review, and marks them Done with the pull request link when it merges. `factory auto` and `factory over9` support it. Single-issue intake still needs Beads.
- Phase runs no longer inherit `LINEAR_API_KEY`.
- `factory auto <epic>` and `factory over9` start another round when open issues were added to a finished epic that is still open.

- `factory over9 [epic...]` builds a queue of planned epics overnight with no person. It needs committed `"autoApprove": true`. Without names it takes every open epic by priority. A held or blocked epic does not stop the rest, an epic waiting on another starts from the base that has the shipped work, no new work starts after `--hours` (default 9), and the run ends with a report in `.git/factory/over9/`. Hard guards and injection suspects still wait for you. `--dry-run` shows the queue first.

## 0.20.1

- Headless OpenCode phase runs set tool-output limits and compaction defaults unless `OPENCODE_CONFIG_CONTENT` is passed through to the runner. The `allowlist` environment policy does not pass through this variable. When a request exceeds roughly 100,000 tokens, Factory clears older tool-result payloads while keeping the last three results and Factory state-tool results. Interactive sessions are unchanged.
- Factory records the branches, tags, and approvals it restores after a tampering check in its write ledgers.
- Benchmark analysis ignores trailing non-assistant records when extracting the final answer.

## 0.20.0

- This repository restores the default hard guards, requires remote status checks for automatic merge, and records bug proof qualification in shadow mode.

- The `real-world-testing` skill helps agents choose tests that exercise the reported failure and verify the fix at the right boundary.

- Windows stations can run committed `npm` setup and test commands using the npm CLI bundled with Node, without invoking a command shell.

- If an unexpected branch or tag changes during advisory review, Factory preserves the change and pauses before primary review for inspection. Releasing that hold authorizes a retry of the inspected run only.

- `factory stats` and Console Insights report time to the next primary outcome by failure cause, with unresolved episodes and incomplete evidence listed separately.

- Status and Console Now distinguish temporary retry delays from exhausted retries. They identify timeouts and interruptions from primary runs and keep temporary waits out of the attention count.

- In Console Runs, open **Session** to inspect recorded OpenCode steps and tool statuses without exposing transcript text in that view. It is read-only and requires no live host connection.

- Issue history now records why proof was blocked, a reviewer requested changes, or approval was pending, denied or could not be applied. These explanations do not grant approval.

- Console Now links retry and integrity holds to the affected run, epic or issue. Older servers can still supply the existing queue without these extra rows.

- Set `phaseLimits` in committed `factory.json` to adjust automatic retry limits and run timeouts for individual working phases.

- `GET /api/v1/board?attention=1` returns actionable retry and integrity holds with primary run references. Existing board requests are unchanged.

- `factory status` shows exhausted retries and integrity holds. Retry advice links to the current phase attempt, not a late result from a previous visit to the same phase.

- Automated epic children can opt into `shadowReview` under native OpenCode and `bwrap`. This experimental second session records advisory findings separately from the primary verdict.

- Factory owns dispatch across Poteto and Thermos. Phase skills guide test-first development and check optional local `OpenSpec:` requirements before code quality.
- `node bench/review.mjs` exports blind review packets, scores human adjudications and builds a private historical HTML dashboard. The [delivery rehearsal](bench/README.md#delivery-rehearsal) exercises a partial cart fix, review rework and epic holds.

- Factory agents tie claims to the requested outcome and distinguish blocked work from proven results. Offline controls test whether the benchmark accepts shallow answers.
- Projects can observe (`qualification: "shadow"`) or block (`"enforce"`) Beads bug handoffs without current station proof. The default is `"off"`. `factory stats` and Console Insights report check counts.

## 0.19.1

### Changed

- Factory can delegate one explicitly requested, uncertain repair to `@deep` for diagnosis, implementation, and proof. `/deep` investigations remain read-only unless a change is requested. `@expert` now advises from read-only evidence.

### Fixed

- Factory Auto pauses a child after two rejected reviews by default instead of repeatedly rebuilding it. Independent children can continue. Use `maxReviewRounds` to change the limit and `factory auto <epic> --release <issue>` to retry a held child.
- Follow-up reviews focus on the previous blockers, the fixes, and their verification.
- Auto rereads issues asynchronously and waits for an integration slot before preparing a merge. The daemon starts unrelated work before waiting on pull request checks.
- Board refreshes index history by issue. The API stops polling when the last stream disconnects and skips historical activity files when checking for updates.

## 0.19.0

### Added

- `factory auto-watch <epic> <minutes>` lets the daemon observe an existing pull request for up to 24 hours and confirm Beads closure after a merge. `factory auto-stop <epic>` stops observation and requests a build stop. `factory auto-unstop <epic>` clears the stop without restarting work. These commands do not cancel GitHub auto-merge.
- Factory records interrupted merges, repair requests and pending epic closure. If a repair request may have succeeded but its receipt is missing, Factory stops for manual reconciliation instead of creating a duplicate.
- `factory stats` reports failure categories, pending approval age and observed spend per completed board issue. Benchmark reports separate agent results, review evidence and cost coverage.

### Changed

- **Upgrade note:** Refresh the epic plan before approving new or changed work. Older plans may need approval again. Factory retains unmarked, modified or unrecognized worktrees for inspection rather than deleting them.
- **Fix proof:** Supply `--expect <failure text>` to `/factory-repro` or `factory repro`, or use the tool's `expect` input. A local pass alone no longer earns `fixed`. The isolated baseline must reproduce the expected failure and the isolated candidate must pass.
- New and resumed phases share admission checks for blockers, file claims and exclusive work. Merge logs report queue waits and slot misses.

### Fixed

- Failed combined integration or holdout checks block merge requests across retries. Factory rechecks approval and committed policy before advancing the epic branch.
- Concurrent launches, resumed sessions and temporary lookup failures no longer release active child capacity prematurely.
- Improved Windows audit-log contention handling and made board concurrency and holdout checks independent of timing and symlink privileges.

## 0.18.0

### Added

- Factory Console: Flow lists the open epics, including ones still waiting for `factory auto`, with their state (queued, running, stopped, or waiting), open and total child counts, and a link to each epic's wave view. It reads the new read-only `GET /api/v1/open-epics` route, which reads the Beads epics in one list call and joins them with the epic automation states.

### Changed

- Factory Console: a running status spins its loader glyph in a badge, while live dots and active timeline bars pulse. Active run status uses one vocabulary on Now, Runs, run detail, and epic nodes, so a blocked run reads `Permission wait` and a retrying run reads `Transient failure` everywhere.
- Factory Console: live updates refresh an open epic page on phase moves, approvals, run lifecycle, permission, and retry events, and refresh the Flow board when a run ends. Nested panels show one stale marker, and the Now status bar marks itself stale while the stream is down.
- Factory Console: while a child run (including a pull request fix child) is active, Needs you no longer flags its epic as stopped or its pull request as failed, the Now Epic panel drops the stopped badge, and the status bar counts the epic as running rather than stopped.
- Factory Console: long issue and epic titles clamp to two lines in cards and headers (one line in compact lists), and Flow scrolls inside each lane and the open-epics list instead of the page or a wrapping container.

## 0.17.1

### Fixed

- CI test fixes. On Windows, the bwrap, container, and limits argv tests that assert POSIX paths or seed a Unix Beads stand-in skip; the limiter probe test pins its platform; the approver test compares a resolved path; the audit test retries its cleanup. In the console Playwright tests, the locale test opens the header's More menu instead of the old language dropdown, and the approve test checks that the decision drops `bd-5` from Now, which also closes its dialog, instead of a success line that unmounts with the row.

## 0.17.0

### Added

- Opt-in real-bwrap tests for the state channel and the per-run store, and a `sandbox` CI job. With `FACTORY_TEST_SANDBOX=1`, a sandboxed process reaches its own channel with its token, a wrong token and another run's token are refused, another run's socket is not visible, and the per-run store is the only OpenCode data directory it can read (the real `~/.local/share/opencode` is not). The tests skip with the probe's reason when bwrap is missing or blocked. The `sandbox` job installs bubblewrap, lifts the Ubuntu 24.04 AppArmor user-namespace restriction, prints `check-host`, and runs these tests and the bwrap smoke run (of-gci.6).
- Scheduled benchmark (`.github/workflows/bench.yml`). It runs weekly and on manual dispatch, only in `tuanpep/opencode-factory` (never on pull requests or forks), with `contents: read`, one run at a time, and a 90 minute timeout. The model comes from the `BENCH_MODEL` variable (or the dispatch input), the budget from `BENCH_BUDGET_USD` (default 2) and `BENCH_BUDGET_TOKENS` (default 2000000), and the provider key from the `BENCH_PROVIDER_API_KEY` secret, exported only to the benchmark step under the variable named by `BENCH_PROVIDER_ENV` (default `ANTHROPIC_API_KEY`). With no model or no secret the job skips, says so in the step summary, and passes. `bench/run.mjs` takes `--budget-usd` and `--budget-tokens`, counts reported cost and tokens after each run, stops starting runs once a limit is reached, marks the results `overBudget`, and exits 3. `bench/compare.mjs` fails only when the score drops below the model's entry in `bench/baseline.json` minus a tolerance (0.1); with no entry, or after the case set changes, it writes `baseline.candidate.json` into the artifact and passes with a notice. The job uploads `results.json`, `summary.md`, and `report.md`, and writes a table to the step summary.
- The Factory Console decides approvals (docs/CONSOLE-APPROVALS.md, child 3). A header chip shows `Approvals locked`, `Unlocked N min`, or `Approvals off`; it opens a dialog to type the 8-character code from the `factory serve --approvals` terminal (wrong codes show the attempts left, a lockout shows the wait), or, when approvals are off, the reason and a copyable `factory serve --approvals` command. When unlocked, Approve and Reject buttons on Now and on Flow cards open a confirm dialog that needs the issue ID typed and takes an optional note (1000 characters at most). Each confirmed decision sends one `Idempotency-Key`, reused on a retry. Every API refusal has its own message in English and Vietnamese, and an expired session asks to unlock again. Activity and the issue timeline show the channel of a decision (terminal, console, auto). The console server proxies `POST` and `DELETE` on `approver/session` and `POST` on `approvals/{id}/decide`, adds the read token on the server, passes the session cookie through at `Path=/api/factory` (HttpOnly, SameSite=Strict), forwards the CSRF token, and refuses a request from another origin; the CSRF token lives in page memory only. The Playwright test for unlock and approve is in `console/e2e/console.spec.ts`.
- `sandbox: "container"` (of-gci.8). A phase run can start in Docker or Podman: `{ "mode": "container", "image": "<ref@sha256:...>", "engine"?, "network"?: "full" | "none", "required"? }`. The image is required and must hold Node and OpenCode. The root is read-only, all capabilities are dropped, the worktree is read-write, the common Git directory is read-only with the same writable parts as `bwrap`, the per-run store is a volume over the OpenCode data directory, and the holdout, the approver directory, and your home are never mounted. Podman is preferred when both exist and runs with `--userns keep-id`. Environment variables pass by name. `check-host` reports the engine and whether the image is present; a run record says `sandbox: "container"`. When the engine or image is missing the run falls back to `none` with a warning, or is refused when `required`. Opt-in real-engine test with `FACTORY_TEST_CONTAINER=1`.
- Per-run resource limits, and `integrate` and `holdout` take a run slot (of-gci.4). `limits: { memoryMB?, cpus?, pids?, required? }` in `factory.json` caps one run. Container mode passes `--memory`, `--cpus`, and `--pids-limit` (a given `pids` replaces the fixed 512). Every other run, bare or under bwrap, and the sandboxed checks (`test`, `integrate`, `holdout`) start under `systemd-run --user --scope -p MemoryMax=... -p MemorySwapMax=0 -p CPUQuota=... -p TasksMax=...` when `systemd-run --user` works, else under `prlimit --as` (memory only), else unlimited with one warning in the run log. `limits.required: true` refuses a run the host cannot limit. Without a limit the runner is unchanged. The merge queue, a single issue's landing, and the base sync now hold a run slot (owner `<epic>/<issue> integrate`) while `setup`, `integrate`, and `holdout` run; with every slot busy a merge waits for the next pass instead of failing, and a landing throws `RunSlotsBusyError` like a phase run. The opt-in `FACTORY_TEST_LIMITS=1` test kills a real runaway runner under `memoryMB`. A race in `runDaemon` that left it waiting a full interval after an abort during a pass is fixed.

### Fixed

- A merged epic child whose review approval failed to apply (for example a busy Beads store timed out during the decision) now gets `factory:done` and loses its earlier `factory:` phase label before it is closed on the next pass. Before, the fallback close left `factory:review`, so the board and Console showed the closed issue in the Review lane.

### Security

- A sandboxed run can no longer move other branches' refs (of-gci.9). The sandbox used to bind the whole common Git directory read-write, so a run could `git update-ref` the base or the epic branch, rewrite `packed-refs`, or delete other worktrees' metadata, which defeats the merge queue. Now the common directory is read-only, and only `objects/`, the run's own `worktrees/<name>/`, and the two directories that hold its branch's loose ref and reflog are writable, with each neighbour entry read-only again on top; `packed-refs` is read-only. A run in the main checkout keeps its Git directory writable but with `refs`, `logs`, `packed-refs`, and `worktrees` read-only except its branch. Before each run Factory writes loose files for packed-only branches next to the run's branch, so those are covered too. As a backstop that also works with `sandbox: none`, `runPhase` snapshots every branch and tag, the `packed-refs` hash, and the worktree names, and after the run marks it `tampered`, restores each moved or deleted ref with `git update-ref`, and lists them in the event. The run's own branch, the branches of other active runs, and refs Factory itself moved (a ledger at `.git/factory/ref-moves.jsonl`) are exempt. Git prints a harmless `packed-refs.lock` error on `git commit` inside the sandbox.
- With `sandbox: "bwrap"`, `test`, `integrate`, and `holdout` now run under bwrap too (of-gci.7). They execute code the agent wrote, and used to run on the host with your full rights. The check sees the same hidden paths as a phase run (an empty home, no `.git/factory`, no approver directory, no `/mnt`), the checkout read-only with a throwaway overlay (build output may be written and is discarded), the common Git directory read-only, and no network (`--unshare-net`). The holdout path is bound read-only for the holdout command only and hidden for the others. `setup` stays on the host: it needs the network and writes `node_modules`. It covers the merge queue, the ship watch, single-issue landing, and the repro and fix checks. With `required`, a check refuses when bwrap cannot start; otherwise it falls back to the host with one logged warning. Set `sandbox: { "mode": "bwrap", "checks": false }` to turn it off.

## 0.16.0

### Added

- Single issues ship when `ship` is configured. A single issue (not an epic child) builds in its own worktree on `factory/<issue>`, cut from the checkout's branch when its plan is approved, and the plan text says that approving covers shipping it. When review approves, Factory commits the worktree, runs the epic child guards (guarded paths, deleted tests, test weakening, hard guards, `integrate`, `holdout`), merges the latest base into the branch, pushes it, opens the pull request, and turns on auto-merge only when the base requires checks, through the same `shipEpic` an epic uses. A guard hit holds the issue in review; `factory release <issue>` (interactive terminal) ships what you inspected. The issue closes when the pull request merges: `factory run <issue>` and every daemon pass read the pull request, then remove the worktree and branch per `ship.deleteBranch`. Without `ship`, issues build in the main checkout as before.
- `factory-fix` re-proves the fix on its final change. In a temporary worktree at the repro base it applies only the test files and expects the receipt's test to fail, then applies the whole change and expects it to pass. The fix receipt records `reproof: { withoutFix, withFix, at }`. A test that passes without the source change makes the verdict `unproven`. A change with only test files records `reproof: { skipped }`.
- Under `autoApprove`, review comments on an epic pull request become fix children. The watch loop reads unresolved review threads with `gh api graphql`. A new thread that is not outdated, whose first comment is from an owner, member, or collaborator who is not a bot, goes into one fix child per pass, quoted as sanitized untrusted text with its file, line, and link. It shares the `ship.fixAttempts` bound with check and conflict fixes. Threads from bots or outside commenters are logged, never acted on. A thread that trips the injection flags makes no child and leaves an `injection suspect:` note. Without `autoApprove`, Factory records how many threads wait for a person.
- `factory library-forget <domain> <entry> --reason <text>` retires a harness library entry. The entry moves to `.factory/library/<domain>/.retired/<entry>`, the reason, date, and person go in `.retired/RETIRED.md`, and it leaves the index. A phase run cannot use it. An entry with at least 3 recorded reuse outcomes that hurt at least as often as they helped is suspended: it stays in the library, stops loading into agent prompts (`factory_library_read`), and `factory library <domain>` lists it under Suspended with its counts and the forget command. A later helped outcome that tips the balance resumes it. There is no OpenCode tool for forget; it is CLI only.
- `factory audit` verifies the hash chain of `events.jsonl` and `runs.jsonl` and exits 1 on a break. `GET /api/v1/health` carries `audit: { events, runs }` (`ok`, `broken`, or `unchained`).
- `factory stats` and `GET /api/v1/stats` show how long each approval gate waits for a person: intake to planning, plan approval, review approval, done, and cancel, with the median and p90 overall and per day (`gateWait`), and cost per day and phase (`costByDayPhase`). `GET /api/v1/capacity` adds `limits: { maxAttempts, maxMergeAttempts, fixAttempts }`. The Console shows the gate waits and the cost matrix on Insights, attempts as `n / max` on Flow cards, and the fix round as `n / fixAttempts` on Ship.

- `holdout` setting: `{ "command": [...], "path": "../myrepo-holdout" }` runs tests the building agent never saw. After `integrate` passes on a merged result, the merge queue (and the base sync before a push) runs the command in the integration worktree. `{holdout}` in the command and the env var `FACTORY_HOLDOUT` carry the absolute path to that process only; no phase run inherits `FACTORY_HOLDOUT`. A path inside the repository or the worktree root is refused. A failure holds the merge like a failing `integrate` and, under `autoApprove`, sends the child back with only "holdout checks failed (N)". The output tail (20 lines) goes to the auto log, never to prompts, events, holds, or Beads. A phase refuses to start when its working directory is in the holdout or a tracked symlink resolves into it. The agent's shell can still read an absolute path outside the repository until the sandbox lands (of-gci).
- `factory serve --approvals` adds the server side of console approvals (docs/CONSOLE-APPROVALS.md, child 1; the console UI is a later change). At an interactive terminal, with a safe approver directory, `serve` prints an 8-character one-time code to its own terminal and nowhere else. It lives 5 minutes and works once; 5 wrong attempts burn it, start a backoff, and print a fresh one. `POST /api/v1/approver/session` with the code mints one in-memory session (15 minutes idle, 8 hours at most) as an HttpOnly, SameSite=Strict cookie plus a CSRF token. `GET /api/v1/approver` shows the lock state and `DELETE /api/v1/approver/session` ends the session. `POST /api/v1/approvals/{id}/decide` needs the read token, the session cookie, `X-CSRF-Token`, a same-origin or Console `Origin`, an `Idempotency-Key`, and the typed issue ID. It refuses non-loopback clients (unless `--approve-from <address>` names one), refuses with 409 `run_active` while a run for the issue is active, and rate limits decisions and unlock attempts. A decision goes through `decideApproval` and records `channel`, a hashed `credential`, and `remote`; `factory approve` now records `channel: terminal`. Without a terminal `serve` stays read-only and says so.

### Fixed

- Intake claims a Beads issue atomically (`bd update --claim`), then re-reads its dependencies. If a blocking dependency opened between the ready check and the claim, Factory releases the claim (open, unassigned) and does not intake the issue. A building run (`factory run`, the daemon) now refuses to start, and records a `not-ready` event with the reason, when no test command is configured, no approved planning outcome exists, or, on the first build in the main checkout, the checkout is dirty.

### Security

- `sandbox` setting in `factory.json`: `"none"` (the default), `"bwrap"`, or `{ "mode": "bwrap", "required": true, "network": "full" }`. On Linux and WSL2 with bubblewrap, `runPhase` runs the whole runner process under `bwrap`: a read-only root, an empty home, a private `/tmp`, `/mnt` hidden (the Windows drive on WSL), the worktree and the common Git directory writable, `.git/factory` invisible, and `.git/hooks`, `.git/config`, and `.git/info` read-only. The holdout and approver directories are hidden, never bound. The OpenCode config is read-only, the cache an overlay, and the data directory a fresh per-run store at `.git/factory/runs/<run>.data/` seeded with the provider credentials through `opencode auth export | import` (OpenCode 2.6 keeps them in its database, not `auth.json`); it is removed after a run that reported an outcome and kept after one that did not. The run record gains `sandbox` (`bwrap` or `none`) and `sandboxNote`. If bwrap is missing or blocked, a run falls back to `none` with a warning in its log, or is refused when `required` is true. `scripts/check-host.mjs` runs a real probe and reads the user-namespace settings. The network stays on for now (`network: "full"`).
- A phase run reports through a per-run state channel instead of writing Factory's state. `runPhase` serves an HTTP endpoint on a private Unix socket (a named pipe on Windows) for the run's lifetime, with a random 32-byte bearer token, and passes `FACTORY_CHANNEL` and `FACTORY_CHANNEL_TOKEN` to the run. `report`, `submit-plan`, `verdict`, `repro`, `fix`, and the plugin's host activity go through it when it is set: the CLI and the plugin tools send the request, and Factory's own process moves the issue, runs the repro and fix tests in the run's checkout, and writes the receipts. Each request is bound to the run's issue, phase, and role, and there is no approve endpoint. Direct writes still work without a channel, and the tamper check stays; the channel does not forbid a direct write until the sandbox hides `.git/factory` (of-gci.5).
- A phase run no longer inherits Factory's credentials. The new `runEnv` setting in `factory.json` is `"scrub"` by default: the run's environment drops `GH_TOKEN`, `GITHUB_TOKEN`, `AWS_*`, `SSH_AUTH_SOCK`, `KUBECONFIG`, names ending in `_SECRET`, `_PASSWORD`, or `_PRIVATE_KEY`, and similar credentials, and keeps model provider keys. `"allowlist"` passes only a base set (`PATH`, `HOME`, `LANG`, `FACTORY_*`, and a few more). Names in `runner.env` always pass. The run log names what was left out. Shipping is not affected.
- A phase run that changes Factory's state by writing it directly is detected and refused. Before each run Factory hashes `approvals.json` and every receipt and records the length and hash of `events.jsonl` and `runs.jsonl`. After it, `approvals.json` and receipts must still match the snapshot or the last hash a Factory writer recorded in the new `.git/factory/writes.jsonl` ledger, and the logs may only grow. On a mismatch the run is recorded as the new result `tampered`, `approvals.json` is restored, a `tampered` event names the files, the run's outcome is ignored, and the issue is held (attempts read as 99) until a person runs it by hand. The ledger is a plain file, so an agent that also forges it is not caught; the sandbox work covers that. The four `factory-run-*` agents now deny edits to `.git/*` and `.factory/*` (planning keeps `.factory/plans/*`).
- Issue text is sanitized before it reaches a phase prompt, an epic plan file, or the intake packet: zero-width, bidi, and control characters, HTML comments, and `<details>` bodies are removed (the summary stays), and the prompt says what was removed. Intake flags text that names Factory tools or commands, tells the agent to ignore instructions, asks for secrets, or pipes a URL to a shell or links a raw script. A flagged issue gets a packet heading, the Beads label `injection-suspect`, an `injection-suspect` event, and `INJECTION SUSPECT` in its approval text. Under `autoApprove`, a flagged epic child never builds on its own: it holds with `injection suspect:` until a person releases it. Detection is pattern-based; it raises a flag and is not a boundary.
- Hard guards hold even under `autoApprove`. The new `hardGuardedPaths` setting defaults to `.github/workflows/**`, `.github/actions/**`, `factory.json`, `.opencode/**`, and `.beads/**`. A project's list extends the defaults; `"!<pattern>"` removes one. A child that changes these always holds for a person with a reason starting "hard guard:", and `factory auto <epic> --release <issue>` still releases it. Ship refuses to push an epic branch whose diff against the base touches a hard guard at content no person released. The approval and run prompt text name the hard guards.
- `events.jsonl` and `runs.jsonl` are hash-chained: each new line carries `prev`, the SHA-256 of the previous line (`genesis` for the first, or the first after an unchained line, so old logs keep working). Appends take a short lock file. An edit to a middle line breaks the next link and `factory audit` names it. The chain detects edits only: anyone who can write the file can rewrite every later line and recompute it.
- A child whose diff weakens tests now holds for a person like one that deletes tests, and `autoApprove` logs it and merges. The new `src/core/test-guard.ts` reads the diff of test files and flags net removed assertions (JS/TS, Python, Go), added `.skip`, `.only`, `.todo`, `xit`, `@pytest.mark.skip`, and `t.Skip`, and a lowered coverage threshold in vitest, jest, nyc, c8, or coverage.py config. The reason reads `weakens tests (<file>: <rule>, ...)`. Snapshot files changed with no source change are only logged. This is not a hard guard.
- The approver state stays out of phase runs, the groundwork for console approvals (docs/CONSOLE-APPROVALS.md, child 2). The new `src/core/approver.ts` names the approver directory (`$XDG_CONFIG_HOME/opencode-factory/approver`, `FACTORY_APPROVER_DIR` overrides) and checks it: not inside a checkout or the worktree root, not a symlink, not group or world writable. Phase run environments always drop `FACTORY_APPROVER_DIR` and every `FACTORY_APPROVER_*` name, even when `runner.env` lists it. The four `factory-run-*` profiles deny read, glob, grep, and edit on paths containing `opencode-factory/approver`. The tamper check hashes the directory's file names and contents, and any change during a run makes the run `tampered` with no ledger exemption. `factory serve` warns when the directory is unsafe. A custom `FACTORY_APPROVER_DIR` is not covered by the profiles, and a shell can still read the directory until the sandbox lands.

### Changed

- The Factory Console is the default board. `factory serve` now serves only the read-only `/api/v1` JSON and SSE API; the built-in server-rendered board pages are removed, along with their form actions (approvals, epic start and stop, child release and send-back, settings), the old `/api/board`, `/api/stream`, and `/api/log` routes, and the settings editor. Approvals stay at an interactive terminal (`factory approve` / `factory reject`) until the Console gains actions. `factory serve` prints the API addresses and the Console URL; `--token-file` keeps the token so the Console can read it. The Console drops its Built-in board link and its navigation label says decisions are made with `factory approve` at a terminal.

## 0.15.0

### Added

- `factory stats [--since 7d] [--by phase|day] [--json]` and `GET /api/v1/stats?since=&by=` summarize runs, events, and approvals over a time range: runs by result (passed, failed, no outcome, transient, interrupted), duration p50 and p90, cost and tokens, tool error rate, attempts per issue, rework (review sent back to building), lead time from the first event to done, time waiting for a person (approval requested to decided), and issues per phase per day for a cumulative flow chart. A range is capped at a year. The type is `StatsResponse` in `opencode-factory/api`.
- API: the stream emits `run.permission` when a run starts waiting on a permission request (or the request changes) and `run.retry` when a run starts retrying a failed model call (or moves to its next attempt). Each carries the run, the issue, and the `permission` or `retry` detail. `run.activity` is unchanged.
- API: `GET /api/v1/epics/{id}/log` returns the tail of `factory auto`'s log for an epic, as text or, with `Accept: text/event-stream`, as an SSE tail that ends when no process runs the epic. It shares its tail code with the run log. An epic with no log answers 404.
- API: `GET /api/v1/capacity` reports the run slots (limit, used, each live holder with its run, issue, and epic when known, and stale lock files), how many epics are running or stopped, and whether a `factory daemon` process is alive. The daemon now keeps `.git/factory/daemon.pid` while it runs. The type is `CapacityResponse` in `opencode-factory/api`.
- API: `GET /api/v1/runs/{id}/trace` returns a run's model steps and tool calls as spans (kind, name, start, end, status, tokens, cost, short input and output previews), capped at 500 spans and 400 characters a preview. A run's current permission wait and provider retry appear as spans too. The type is `RunTraceResponse` in `opencode-factory/api`.
- Factory Console: redesigned around six destinations (Now, Flow, Runs, Ship, Insights, and Activity), with navigation in the header, a command palette on Ctrl+K, and go shortcuts. Now opens with a status bar (run slots, epics, daemon, finished today, pass rate, cost, median wait for a person, with 7-day sparklines), a ranked "Needs you" list, a Running table of live runs (phase step, time against the phase's usual time, idle, cost, activity sparkline, last tool), and epic progress by child state. Flow replaces the board and epics list with pipeline lanes and a collapsible cumulative flow chart. Runs shows a timeline over a dense table, and a run's detail is a compact trace with a side panel for the selected step. Ship shows each epic pull request; Insights shows cost, outcomes, durations, rework, and tool errors; Activity is a filterable event feed. An epic page shows its waves, merge queue, and `factory auto` log tail. The attention count shows in the Now tab, the tab title, and the favicon; browser notifications are opt-in from the header menu. A Playwright smoke test runs the console against a mock factory server. Design in `docs/CONSOLE-REDESIGN.md`. The console stays read-only.

### Changed

- Factory Console: theming matches agent-factory Studio (Ant values on Mantine, brand blue, compact 14px text and 32px controls). Status badges use the same palette names, show with colour and shape, keep warning for stuck, blocked, and stopped, and error for failures; live runs pulse.

### Fixed

- A `factory auto` started from the OpenCode plugin runs the CLI on node. Inside OpenCode, `process.execPath` is the compiled `opencode` binary, so a detached start ran `opencode factory.js auto ... --dir` and exited with `Unrecognized flag: --dir`, and agents got a broken `FACTORY_CLI`. `cliRuntime` keeps `execPath` only for node or bun and falls back to node on `PATH`.

## 0.14.2

### Fixed

- Epic pull requests no longer conflict just because the base moved while the epic built. Before every push, Factory fetches the base and, when the epic branch lacks it, merges it in the integration worktree, runs `setup` and `integrate` on the result, and moves `factory/<epic>`. A clean merge that passes ships without an agent and spends no fix round. A conflict, or a merge that fails `integrate`, waits for a person, or under `autoApprove` becomes a fix round (the agent starts from the merge). Factory still never pushes the base.
- A pull request GitHub holds because it is behind a base that requires up-to-date branches (`mergeStateStatus` `BEHIND`) is brought up to date and pushed again. Before, it showed "auto-merge on" until `watchMinutes` ran out and never merged.
- A pull request that was waiting because of a conflict or a failing check goes back to open once GitHub no longer reports the problem. Before, it kept its stale note.
- A child whose commits change no file compared with the epic branch, such as a fix round whose base merge nets out, still lands. Before, the merge queue called it "no change" and dropped the base merge.

- With `"requireChecks": false`, a pull request into a branch with no protection is merged directly (still pinned to the pushed commit). Before, GitHub refused auto-merge ("Protected branch rules not configured") and the pull request stayed open. Nothing on such a branch holds the merge for CI.
- When auto-merge or the direct merge is refused, Factory still reads the pull request, so a conflict or a failing check is recorded and full auto can start a fix round. Right after a pull request is opened, Factory reads again for a few seconds while GitHub has not yet said whether it conflicts.

## 0.14.1

### Fixed

- A pull request that a person merged on GitHub is recorded as merged, and the epic closes in Beads. Before, once the epic branch was deleted, Factory recorded the ship as failed ("factory/<epic> is missing, so there is nothing to push") and left the epic open, which kept its dependents blocked. Run `factory auto <epic>` once to repair an epic shipped this way.
- With `"requireChecks": false`, a pull request that GitHub can merge at once is merged directly (still pinned to the pushed commit) when GitHub refuses to turn on auto-merge for it ("clean status").

## 0.14.0

### Added

- Full auto fixes its own pull request. When an `autoApprove` epic's pull request has a failing check or conflicts with its base, Factory no longer waits for you. It creates a new child issue on the epic and builds it in its own worktree off `factory/<epic>`. For a failing check, the issue carries the check names, links, and the tail of the failed steps' logs (`gh run view --log-failed`). For a conflict, Factory fetches the base and starts the child with the base merged in, conflicts and all. The child goes through review and the merge queue's `integrate` check like any other, then Factory pushes the epic branch again and keeps watching. GitHub auto-merge is turned on again if the push dropped it. The new `ship.fixAttempts` setting (default 2, 0 turns it off; also on the web board's settings page) bounds the rounds. Past it, the pull request waits for you. Without `autoApprove`, a failing check or a conflict waits for you as before. A round runs only when the pull request's head is the commit Factory pushed, so Factory never fixes over someone else's push. The ship state gains `fixing`, `fixRounds`, `fixIssue`, `failing`, `conflict`, and `head`; the API's `epic.ship` event carries them.
- A settings page on the web board (`factory serve`, linked from the top bar) edits every `factory.json` setting, through a form or as raw JSON. Factory still trusts only HEAD, so saving validates the file, writes it, and commits only that path on the current branch (`chore(factory): update factory.json from the web board`). It refuses when the page is stale, when `factory.json` has uncommitted or staged edits, or when HEAD is detached, and puts the file back if the commit fails (for example, a pre-commit hook).
- `factory auto-plan` warns when `factory.json` sets `integrate` but no `setup`: the merge check runs in a fresh integrate worktree with no installed dependencies. `node scripts/check-host.mjs`, run in a repository, prints the same note.

### Changed

- Full auto runs without a person through passing failures:
  - A phase run that ends without an outcome because of a passing error (OpenCode's `database is locked`, a network error, a provider rate limit or overload) is retried after 30 s, doubling up to 10 minutes. It counts toward `maxAttempts` only after 3 such failures in the phase. A timeout still counts at once. The daemon follows the same rule.
  - A run whose Factory process died (a killed `factory auto`, a closed terminal) is recorded on the next pass, with the outcome it reported if any, and its runner is stopped once Factory confirms the process is still that run's (on Linux by its `FACTORY_RUN`), so a reused process ID is never killed. Before, it was never written to `runs.jsonl`.
  - A child held by a passing failure (Beads busy, a git lock, a setup command's network error) is retried by Factory after 1, 2, then 4 minutes, and only then waits for you. Other holds wait for you as before.
  - `factory auto` waits longer after each failed scheduler pass, up to 5 minutes, and stops after 8 in a row instead of 5. Beads has been seen failing for minutes under load.

### Security

- A headless phase run fails closed. The plugin tools and the `factory` command refuse to act on any issue when `FACTORY_RUN` is set without `FACTORY_ISSUE`, and the plugin refuses an outcome for a phase other than the run's own (`FACTORY_PHASE`).
- The harness library refuses to write when `.factory` is a symlink or not a folder, so a committed link cannot send writes outside the checkout.
- `factory repro` builds its worktree inside a fresh private temporary folder instead of reusing a deleted folder's name.
- `factory serve` sends `x-content-type-options: nosniff` and same-origin opener and resource policies, counts the form body limit in bytes (413 when over), answers a malformed `%` escape with 400 instead of 500, and allows at most 64 open live streams (503 past it).

### Fixed

- `factory auto <epic>` and `factory auto-plan <epic>` name the issue that blocks an epic. Before, an epic blocked by another open epic (a Beads `blocks` dependency) started nothing and only said "Run factory auto <epic> again to continue". Now the plan refuses to start with "<epic> is blocked by <id> (open: <title>)", and a run that ends with nothing able to start says the same.
- A merge check that cannot find a program (exit 127, such as `turbo: command not found`, or a missing executable) holds the child with the error and how to fix it. Before, the child went back to building, though an agent cannot install tools in the integrate worktree. Release it with `factory auto <epic> --release <issue>` once fixed.
- A `Files:` entry that says there is no claim, such as `- (none; process task)`, `Files: (none)`, or `Files: none`, no longer counts as a claimed path `(none`. Bullets written with `•` are read too.
- `factory auto` and `factory auto-plan` retry a Beads read that fails at startup (up to 3 tries) instead of ending at once, as the scheduler already does during a run.
- A phase, test, or `gh` command that times out always ends. Before, a grandchild that left the process group and kept the output open could keep Factory waiting forever after the kill.
- Two processes can no longer both take over a dead holder's Beads write lock, and a call that outlived the stale limit no longer deletes the lock another process took over.
- An atomic JSON write that fails removes its temporary file.

## 0.13.2

### Fixed

- The `opencode-host` CI job installs the Beads CLI reliably. Newer npm skips global install scripts that `allowScripts` does not cover, so `@beads/bd` never downloaded its binary and `bd --version` failed. The job now allows that script and reruns it, up to three times, if the binary is still missing.

## 0.13.1

### Fixed

- `factory auto <epic>` resumes an epic whose children are all closed but not all merged, for example after a person runs `factory approve` on a held child. Before, every resume path refused with "has no open child issues".
- Releasing a held epic child no longer turns off the merge guards for good. A release after a guard hold lets only the commit that was held merge; any later build is checked again for guarded paths, deleted tests, and edits outside its `Files:` claim. Releasing a merge or run failure only retries it.
- A failed Beads read no longer ends an epic run when no agent is running. The run retries on the next pass and stops only after 5 failures in a row.
- A held child whose worktree setup failed gets its worktree back (from its branch, or the epic tip) when released, so runs no longer start in a missing folder. A leftover folder that is not a worktree is named in the hold, and a child Beads left without a phase label goes to building.

## 0.13.0

### Added

- A machine-wide limit on agents running at once. Every phase run (`factory run`, `factory daemon`, `factory auto`) now holds one of this computer's run slots, so several epics and a daemon together no longer pile agents onto a laptop: before, each `factory auto <epic>` allowed `autoConcurrency` (3) on its own, and the daemon and manual runs added more. Set the limit with `maxRuns` in `factory.json` (default 2, at most 64); `FACTORY_MAX_RUNS` overrides it on one machine. When the pool is full, the daemon and `factory auto` wait for a slot (an epic keeps polling instead of stopping) and `factory run` fails with who holds the slots. `factory status`, `factory auto-status`, and `factory auto-plan` show the limit.

### Changed

- Epic automation (`factory auto`) is faster and no longer freezes running agents while it polls. Beads reads (`show`, `children`, `ready`) no longer block the event loop. Each scheduler pass runs its two reads together, and skips the ready read when every slot is busy. The state directory resolves once per process instead of spawning `git` for every state file. The runs log is parsed only when it changes, and a pass with no releases no longer rewrites the epic state. On an 8-child benchmark with `bd`-like 200 ms reads, total time fell from 37 s to 16 s, `git` spawns from 503 to 178, and the longest event-loop stall from 6.4 s to 0.8 s.

### Removed

- `factory auto-ship` and `factory auto-release`. `factory auto <epic>` is the one epic command: it builds, merges, ships, and resumes, and `factory auto <epic> --release <issue>` releases a held child. The old names now fail with a message that says what to run.

## 0.12.0

### Changed

- `npm run opencode:sync` compiles the plugin, refreshes OpenCode config assets (`scripts/install-opencode.mjs`), and builds the console for production use with a local clone.
- `npm run console` serves the production Next.js build (`next start` on port 4202). Use `npm run console:dev` for `next dev`.
- `collectBoard` loads Beads issues in parallel and reuses cached `bd show` answers for a few seconds, so `factory status`, the daemon, and the web board stay responsive when many issues are on the board. `factory serve` shares that cache with epic and issue pages. Repeated reads of `events.jsonl` reuse the parsed log until the file changes.

## 0.11.0

### Added

- Epic automation can ship. Commit a `ship` setting in `factory.json`, for example `"ship": { "autoMerge": "squash" }`. When every child has landed, `factory auto` pushes `factory/<epic>` to the remote, opens a pull request into the branch the epic started from, and turns on GitHub auto-merge. GitHub then merges it once the base branch's required checks and reviews pass. Factory watches the pull request (up to `watchMinutes`, default 60). When it merges, Factory closes the epic in Beads and deletes the epic branch. Settings: `pr` (`ready` or `draft`), `autoMerge` (`squash`, `merge`, `rebase`, or `false`), `remote` (default `origin`), `deleteBranch` (default true), `requireChecks` (default true), `watchMinutes`. `"ship": true` opens the pull request and leaves the merge to you.
- Auto-merge stays off when the base branch requires no status checks, because GitHub would merge at once and skip CI. The pull request still opens and waits for you. Set `"requireChecks": false` to allow it anyway.
- `factory auto <epic> [--release <issue>] [--no-watch]` is the one epic command: build, merge, ship, release held children, and rerun to resume. `factory auto-release` and `factory auto-ship` stay as aliases for scripts. Releasing a held child resumes the epic in the background when nothing is already running.
- The plan a person approves says what shipping will do. Factory still never pushes the base branch itself, and uses the `gh` command and your own Git credentials.
- The epic page shows the pull request, its status, and its checks. The web board can resume shipping. The `/api/v1` stream has a new `epic.ship` event, and `AutoState` carries `ship`. The console refreshes epics on it.

## 0.10.0

### Added

- Factory Console: a read-only monitoring web app in `console/`, an npm workspace run by Turborepo (`npm run console`, `npm run console:check`, `npm run console:build`). It reads `factory serve`'s `/api/v1` API through a server-side proxy that keeps the token out of the browser. Screens: overview, board, runs and run detail with a live log tail, epics and epic detail, and issue detail. English and Vietnamese. A new `console` CI job checks and builds it. The plugin package is unchanged: `files` leaves `console/` out.
- A versioned, read-only web API in `factory serve`: `/api/v1/health`, `board`, `runs`, `runs/active`, `runs/{id}/log`, `epics`, `epics/{id}`, `issues/{id}`, `events`, and a typed SSE `stream` (`phase.moved`, `approval.requested`, `approval.decided`, `run.started`, `run.ended`, `run.activity`, `run.stuck`, `epic.child`, `resync`) that replays missed events after `Last-Event-ID`. The token goes in `Authorization: Bearer` or `?token=`. The types are exported as `opencode-factory/api`. The built-in board pages now refresh from this stream. The old `/api/board`, `/api/stream`, and `/api/log` still work.
- `factory serve --token-file <path>` keeps the board token in a file (mode 0600) so a separate console can reuse it across restarts.
- The `"opencode"` runner runs each phase as its own OpenCode session, as a hidden phase agent whose permissions OpenCode enforces. `factory-run-triage` and `factory-run-review` cannot edit and get read-only `git`. `factory-run-planning` can write only under `.factory/plans/`. `factory-run-building` edits the checkout but not `factory.json`, `.opencode/`, or `.env` files. None can start subagents, ask questions, fetch the web, or approve. The session ends the phase with the plugin's tools instead of shell commands. Before, every phase ran as the `factory` agent, and triage and review were read-only only by instruction.
- Phase runs stream OpenCode's JSON events. `runs/<run>.log` holds a readable transcript (tool calls, errors, text), `runs/<run>.events.jsonl` keeps the raw events, and the run record, `factory run`, and the web board show the OpenCode session ID.
- A runner command can use `{agent}`, the phase agent's name.
- Live run activity. Under the `"opencode"` runner, Factory keeps `runs/<run>.activity.json` current from the JSON stream: steps, tool calls and failures, the latest tool or text, tokens, and cost. Inside the run, the plugin watches its own OpenCode server's events and writes `runs/<run>.host.json`: provider retries, permission requests, compaction, the session's cost, and how the session ended. The web board's "Running now" table, the issue and epic pages, and `factory status` show what each run is doing and what it has cost so far. A run blocked on a permission request shows as stuck at once, because nobody can answer it in a headless run. A run waiting on a provider retry no longer shows as stuck. The run record keeps the totals as `usage`, and `factory run` prints them.
- A real-host test of the session runner (`FACTORY_TEST_OPENCODE=1`, with `bd` installed). The fake model plays scripted tool calls through real OpenCode and Beads, and the test checks that edits outside a phase's profile are denied. A new CI job, `opencode-host`, runs both real-host tests on OpenCode 2.6.4 and Beads 1.3.4.
- A smoke test against a real OpenCode host: `FACTORY_TEST_OPENCODE=1 node --test scripts/opencode-smoke.test.mjs`. It loads `dist/` with `opencode run --standalone` in a temporary config directory. A test-only plugin answers model requests through the `session.http.request` hook (OpenCode 2.4.4 and later), so it spends no tokens. It checks installed assets, the `factory` agent, the injected workflow, and tool registration.
- `scripts/check-host.mjs` flags a `plugin.use` policy that blocks this plugin. OpenCode 2.5 matches Git and local plugins only by their exact source. The finding prints the allow statement to add. SETUP.md explains the rule.
- `scripts/check-host.mjs` and `factory init` warn when the installed Beads is older than 1.3.0, or is 1.2.0 or 1.2.1, which were published without release testing.
- A test that every shipped subagent denies the `subagent` action. OpenCode 2.6 raised the default nesting to 2, and Factory's child limits count children per parent.

### Changed

- Beads links point to `gastownhall/beads`, its current home.
- In a headless phase run (`FACTORY_RUN` set), the plugin's outcome and station tools act only on `FACTORY_ISSUE`. They record moves under the Factory run ID, with the OpenCode session as `hostSession`.
- A `factory-run-<phase>` agent may report only its own phase.
- The read-only phase agents say their shell runs only single read-only `git` commands, and allow the exact `git status` command the `factory-triage` skill uses. In real runs the model chained commands with `&&`, was denied, and then concluded it had no shell.
- The real-host smoke test accepts OpenCode 2.6's Code Mode catalog format.
- Harness compose records what each edit did, adapted from [Harness²](https://github.com/google-research/harness2). `factory_harness_compose` and `factory harness-compose --edit component|verdict|change|observed` take one row per changed component, with the verdict `helped`, `hurt`, `no observed effect`, or `confounded`. An adoption needs a row for every kept component and at least one marked `helped`, and it refuses a kept edit marked `hurt`. The rows go into `EXPERIENCE.md`.
- A probe can record that its run produced no outcome (`delivered: false`, `--no-outcome`). A slot whose probe delivered nothing cannot be kept.
- Lessons take an optional `confidence` (`high`, `medium`, or `low`), and the index shows it.
- `factory_library_reuse` and `factory library-reuse --outcome` record whether applying an entry `helped`, `hurt`, or had `no-effect`. The index counts outcomes per task and adds a caution to an entry that hurt at least as often as it helped. Factory treats library entries as hypotheses to re-check.
- The `factory-harness` skill counts failures across base runs, maps each failure to the cheapest fitting edit, labels workspace facts apart from procedures, and says that keeping the base is a valid outcome.

## 0.9.1

### Fixed

- Full auto: switching `autoApprove` on for an epic that is already running clears the holds that waited for a decision (guarded paths, edits outside a claim, deleted tests, pending outcomes, a child that left building) when the automation starts again, including holds recorded by 0.9.0. Each hold now records whether it waits for a decision or for a fix.
- Full auto: a child whose issue closed before it landed, and whose merge then conflicts or fails the integrate check, is reopened and sent back to building with the merge finding, instead of waiting for a person.
- The web board no longer lists approvals that `autoApprove` decides for children an automation owns.

## 0.9.0

### Added

- Epic automation: `factory auto-plan`, `factory auto`, `factory auto-status`, `factory auto-release`, and the OpenCode `factory_auto` tool. A person approves a Beads epic's plan once (`bd swarm validate` waves and `Files:` claims). Factory then builds ready children in parallel git worktrees beside the checkout, reviews each, and lands it on `factory/<epic>` through a serial merge queue. The queue runs the committed `integrate` command on the merged result and moves the branch with a compare-and-swap. Guarded paths, deleted tests, out-of-claim edits, and repeated failures wait for a person.
- `factory.json` settings `integrate`, `autoConcurrency` (default 3), `maxMergeAttempts` (default 2), and `guardedPaths`.
- Full auto: `"autoApprove": true` in the committed `factory.json` starts an epic without a person and lets Factory decide every approval itself. Guarded paths, deleted tests, and out-of-claim edits merge (logged as `auto-approve-merge` events), pending `done` and `cancel` outcomes are approved, children that replan or rest go back to building up to `maxAttempts` times, and children added after the start join the plan. The `integrate` check still gates every merge; a child that keeps failing still stops.
- Monitoring on the web board (`factory serve`). The page updates live through Server-Sent Events. It flags stuck runs (`stuckMinutes`, default 20) and stopped automations. Epic pages show waves and child status, with approve-and-start, resume, stop, and release buttons. Issue pages tail the agent's log and show the diff, plan, runs, and timeline, and a change in review can be sent back with a note. Browser notifications are optional. Forms check the token and the request origin.

### Changed

- Factory state resolves through the common Git directory, so runs in linked worktrees share the board, approvals, and receipts.
- Beads writes take a cross-process lock (`.git/factory/beads.lock`), because parallel runs report outcomes at the same time.
- `factory daemon` skips issues that an unfinished epic automation owns.

### Fixed

- The web board on WSL and other setups where localhost misbehaves. `factory serve` also listens on IPv6 loopback, and takes the next free port when 4477 is taken (WSL in mirrored mode shares ports with Windows). It prints every address it answers on, compares host names without regard to case, and names the allowed addresses when it refuses a host. `--host 0.0.0.0` (or a specific address) also answers on this machine's addresses, for WSL NAT networking or another device, without a Host-rewriting proxy that would switch off the board's DNS-rebinding and cross-origin checks.
- Closing an issue that Factory claimed (on `done`) now acts as Factory's claim. Beads 1.3 refuses a close from anyone but the assignee, which left issues labeled `factory:done` but still open.

## 0.8.3

### Changed

- A warm plugin load stats the installed assets and returns. It no longer hashes every bundled file, and it never copies `node_modules` (including `pstack/skills/poteto-mode/scripts/node_modules`). An owned copy of that tree from an older install is removed on the next full install.
- The daily loop edits a named file in the same response that reads it. `AGENTS.md` and `docs/agent-progress.md` are opened when the home is unknown or the request cites them. The model call after the deciding check reports the result.
- The context hook sends the daily loop and **Place the change** to `factory` and `code` only. `review` receives the guardrails. Factory no longer repeats Verify and Replay, and its scheduling note is the limits the plugin enforces.
- A headless phase prompt inlines that phase's primary skill and names the rest. A building run no longer pastes `factory-repro`, `factory-fix`, and `factory-self-review` up front.

## 0.8.2

### Added

- Harness library under `.factory/library/<domain>/` with domains `bug-with-test`, `known-home`, `unknown-cause`, and `workflow`. Factory reads the index before routing, applies a matching cue only when it fits, and records reuse.
- `factory-reflect` and `factory-harness` skills, OpenCode tools (`factory_library_*`, `factory_harness_*`), and matching `factory` CLI commands (`library`, `library-reuse`, `harness-propose`, `harness-probe`, `harness-compose`, `lesson`, `harness-approve`). Compose and retain ask a person; headless runs leave them pending.
- GitHub Actions `check` workflow and a shared `scripts/run-tests.mjs` runner so `npm test` compiles then runs the suite.

### Changed

- OpenCode V2 entry uses `Plugin.define` from `@opencode/plugin` (Promise API), matching the 2.5.x server plugin docs. Declares `@opencode/plugin` as an optional peer; OpenCode supplies it at load time. Package exports `./server` as an alias of the main entry.
- Host adapter types track OpenCode 2.5 command `delivery`, session create fields, and tool context `signal` / `progress`.
- Background child tracking and concurrency limits: a resumed child releases and retakes a slot until it goes idle.
- `factory serve` accepts port `0` for an OS-assigned local port.
- Review and thermos agents deny shell process substitution (`<(...)`).
- Tests and CI target Node compatibility across platforms.

### Removed

- Legacy `scripts/verify-opencode.ps1`, `scripts/verify-opencode.sh`, and `scripts/check-opencode-docs.ps1` (use `npm run check` / `node scripts/verify-opencode.mjs`).
- Unused `thermos/assets/logo.png`, `pstack/.gitignore`, and `.audit/opencode-docs.tsv`.

## 0.8.1

### Changed

- Factory makes follow-up edits to files it already knows itself instead of dispatching `@code`. In a traced 0.8.0 session a small animation change took 30 minutes through `@code` and `@review`; a similar change to the same file, made by Factory alone, took under 5.
- Review runs for large changes (more than about five files or 200 lines), security, shared-state concurrency, persisted data, or a broken API, CLI, or data format, and when you ask. Changing behavior the user sees is no longer enough on its own, so small features and visual changes get no reviewer.
- Only broken requested behavior, regressions, security holes, and data loss block a change. Cosmetic flaws and rare edge cases are listed for you to decide.
- Factory stops and reports when the request works, and asks before a small request grows into a second round of fixes.
- Repository-wide checks run once, on the final diff. Browser tests run alone, since running them beside other checks made a timing-sensitive test fail. Checks that already fail for an unrelated reason are not rerun.

## 0.8.0

### Changed

- Factory ends its response while a child runs instead of re-reading the child's files and repeating its checks. In traced sessions on 0.7.0, 61% of Factory's model calls happened while a child was already doing or reviewing the work.
- Review is one round: Factory finishes its checks, dispatches reviewers, waits for all of them, fixes blocking findings in one batch, and rechecks once. A third round needs your request.
- `@thermos-review` runs only on request or when a diff touches authentication, authorization, secrets, payments, or existing persisted data. `@thermos-quality` runs only on request. Both used to run on every diff Factory judged high risk.
- Reviewers take reported exit statuses as given instead of searching shell logs, and read each file once.
- `typescript-best-practices` no longer loads for read-only work, and no longer asks for a second skill first.
- The GitHub repository is now `tuanpep/opencode-factory`; the docs and package links use that name. Installs configured as `github:tuanpep/opencode-pstack` keep working through GitHub's redirect. Keep only one of the two names in `plugins`.

### Fixed

- `@review` could not run `git diff <base> -- <paths>` or read a file at the base with `git show <ref>:<path>`, so it could return without a verdict. Both now work, with chaining, redirection, and `--output` denied; `git log` stays denied. The thermos reviewers can also run `git status`, `git ls-files`, `git ls-tree`, and `git rev-parse` with arguments.
- `typescript-best-practices` pointed at skill names that do not exist (`type-system-discipline`, `boundary-discipline`).

## 0.7.0

### Changed

- Factory makes small changes with a known home itself instead of dispatching `@code`, and looks at the reported files before dispatching `@research`. On the new benchmark a small bug fix fell from about 150 s and 37 model calls to 45 s and 7.
- Factory no longer sends every change to `@review`. It dispatches a review when the change is large, changes or removes intended public behavior, touches security, concurrency, or persisted data, or when you ask. A small fix proven by a passing check gets no reviewer; ask for one when you want a second opinion.
- Each check runs once and reruns only after files change. Factory does not repeat a child's baseline replay when the report gives both exit statuses.
- `factory`, `code`, and `review` batch independent reads and commands, and skip documentation lookups for small changes that use only the standard library or existing patterns.
- `/factory` describes the same routing.

### Added

- `npm run bench` runs small real tasks through your own OpenCode and reports where the time goes; `npm run bench:startup` measures the plugin's load cost without a model. See `bench/README.md`. The benchmark is not part of the installed package.

## 0.6.1

### Fixed

- Factory could not edit files outside `.factory/`, so `/deep`, `/poteto-mode`, `/compat`, and `/learn`, which run on Factory, failed whenever they had to change a file. Factory may now edit. It edits only trivial changes (one file, a few lines), evidence notes, and plans itself, and dispatches the rest. Shell access already let it write files, so the old denial blocked only the reviewable edit tool.

### Changed

- Factory picks one route per task: edit here, `@code`, `@research` then route, `@worker` slices, or `@expert`.
- Factory writes every brief to stand alone: goal, home and owned paths, known facts, constraints, the check that proves done, and what to return.
- Factory treats a child's report as a claim: it reads the diff and reruns the deciding check, and after a failure it sharpens the brief once or takes another route instead of resending the same brief.

## 0.6.0

### Removed

- The `deep` agent. Factory never dispatched it and it could not spawn, so it duplicated Factory's own research-then-implement path. `/deep` still runs on Factory. An unchanged `deep.md` from an earlier install stays in the OpenCode config until you delete it.

### Changed

- Only Factory calls `@thermos-review` and `@thermos-quality`. `@review` can no longer spawn them, so no dispatch chain is more than one hop deep.
- `@code` reports an unknown cause back to Factory instead of suggesting `deep`.
- `@thermos-review` and `@thermos-quality` read the diff and changed files themselves with read-only `git`, `gh`, and `glab` commands. Factory passes only the problem, the base, and the proof command, so it no longer copies the diff into its own context and writes it out once per reviewer.
- `/thermos` runs on Factory. It ran on `@review`, which can no longer dispatch thermos.
- The `why` skill is a 5.5 KB core (was 20.5 KB). The evidence-category guide moved to `references/source-playbook.md` and the failure modes to `references/epistemics.md`; the output format lives in `references/synthesizer-prompt.md`. Removed the "query all seven categories" and "one investigator per category" rules, which contradicted the two-researcher limit.
- The `thermo-nuclear-code-quality-review` rubric is 5.9 KB (was 13.3 KB). Its five overlapping lists are now one set of standards, remedies, and an approval bar. Crossing 1000 lines is no longer a presumptive blocker, which contradicted its own "a line count alone is not a finding" rule.
- `@review`'s review-by-kind table is a short list.
- `WORKFLOW.md` keeps only the rules shared by `factory`, `code`, and `review` (about 2.1 KB, down from 5 KB). Routing, the agent roster, and scheduling live only in `factory.md`, so Factory no longer reads them twice and `code` and `review` no longer receive routing they cannot use.

## 0.5.1

### Fixed

- OpenCode could not install or update to 0.5.0 from GitHub: `opencode plugin update` failed with `git dep preparation failed`. OpenCode's embedded npm builds a Git dependency that defines a `build`, `prepare`, `prepack`, or install script by re-running npm through its own binary, which does not accept npm's arguments. The compiled `dist/` is now committed, the `build` and `prepare` scripts are gone (`npm run compile` replaces `build`), and a test fails if any of those scripts returns.

### Changed

- `npm run check` also fails when the committed `dist/` differs from a fresh compile of `src/` (`npm run check-dist`).
