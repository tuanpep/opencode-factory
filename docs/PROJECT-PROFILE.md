# Project profile

Who opencode-factory is for, where it is going, and how to decide what to build next. [PROJECT-SURVEY.md](PROJECT-SURVEY.md) describes the code as it is. This page describes the direction. It changes less often than the survey, and each change here should carry a reason.

- Profile updated: 2026-12-22, at v0.20.0
- Owner: tuanpep (sole maintainer)
- Stage: pre-1.0. Interfaces can change between minor versions, and CHANGELOG.md says when they do
- Keep it current: see [Updating this profile](#updating-this-profile)

## Identity

| Field | Value |
|---|---|
| Name and plugin id | `opencode-factory` |
| Install source | `github:tuanpep/opencode-factory` (formerly `tuanpep/opencode-pstack`) |
| Shape | One npm package: an OpenCode V2 server plugin and the standalone `factory` command, over one core |
| License | MIT. Board, skills, and review rules adapted from Mastra Factory (Apache-2.0) |
| Runtime | Node 20 or later, OpenCode V2 (real-host tests on 2.4.6 and 2.6.4), beads_rust (`br`) 0.7.6 or later |
| Distribution | GitHub install, committed `dist/`, no build step at install time |

## Vision

opencode-factory becomes a complete software factory with OpenCode as its core harness. An issue enters through Beads or a Linear project, moves through triage, planning, building, and review as OpenCode sessions, and leaves as a reviewed change with evidence. A person approves the moves that matter.

OpenCode is the runtime, not one runner among several. Sessions, permissions, subagents, events, and worktrees come from OpenCode. The generic `{ command }` runner stays for compatibility, but new features do not need parity with it.

## Users and jobs

1. **A developer at the terminal** who wants daily work done well: a known-home edit, a blind review, an investigation. They talk to the `factory` agent.
2. **A developer with a backlog** who wants issues carried from intake to done with approvals: the phase board, the daemon, and the Factory Console.
3. **A developer with an epic** who wants it built in parallel and merged safely: epic automation, and full auto when they trust it.

Out of scope: hosted or multi-user service, non-OpenCode coding agents as first-class hosts, and running commands taken from issue text.

## Decision rules

Use these to settle a design question before asking the user.

1. **OpenCode-native first.** Prefer `ctx.session`, `ctx.event`, `ctx.permission`, `ctx.worktree`, and automations over subprocesses, log tailing, or git plumbing. Weigh how stable each API is, and guard every host-facing change with the real-host smoke test.
2. **A person approves what matters.** Intake to planning, plan, review, done, and cancel need a person, unless `autoApprove` delegates them for an epic's children. No tool lets an agent approve its own work.
3. **Evidence over claims.** A fix needs a repro receipt and a passing test. A harness edit needs an edit row with a verdict, and a kept edit must have helped (the Harness² rules).
4. **Least privilege per phase.** Each phase agent gets only the tools its phase needs, and OpenCode enforces it. Prompt text alone is not a boundary.
5. **Trust only HEAD.** Configuration comes from the committed `factory.json`. Issue text is quoted as untrusted and never executed.
6. **Few round trips.** Small known-home changes are made by Factory itself. Review runs once, and only when the change is risky.
7. **Core stays host-free.** `src/core/` imports nothing from OpenCode. Adapters in `src/opencode/` stay thin.
8. **Few dependencies.** Runtime dependencies are `zod` and `jsonc-parser`. Adding one needs a reason in the commit.
9. **Plain writing.** Docs, skills, and agent prompts use short, declarative sentences.
10. **Qualify the outcome.** The result must advance the user's goal without making the recipient reconstruct the work. Check the artifact separately from the handoff. Calibrate new gates against bad work, valid alternatives and honest uncertainty before enabling them.

## Engineering principles

Protect correctness, permissions and proof before simplifying. Prefer simplicity over reuse when the two conflict.

- **KISS:** Choose the simplest safe path to the requested behavior, not the fewest lines. Keep security checks explicit.
- **YAGNI:** Name the current consumer before adding a switch, dependency or extension point. Keep existing compatibility promises.
- **DRY:** Give each decision one owner. For example, the daemon and epic scheduler must agree on phase limits, not on how to schedule work.
- **Avoid the wrong abstraction:** If two policies can legitimately change independently, keep them separate. Similar sandbox setup does not imply identical permissions.
- **Least privilege:** Enforce permissions at the phase boundary. Check both the required action and the nearest forbidden action.
- **Idempotency:** A lost reply does not mean a write failed. Reconcile the recorded state with the original intent before retrying. Never carry consent over to changed work.
- **End-to-end verification:** Check the requested outcome on the final candidate. A completed session or proof for an earlier diff is not enough.

## Definition of done

A change is done when:

- `npm run check` passes (typecheck, `dist/` drift, asset validation, and the test suite).
- `dist/` is recompiled and committed with the `src/` change.
- New behavior has a test. A host-facing change also passes `FACTORY_TEST_OPENCODE=1` locally or in the `opencode-host` CI job.
- CHANGELOG.md has an `Unreleased` entry that says what changed for the user.
- PROJECT-SURVEY.md is updated if a module, interface, state path, test file, or known gap changed.
- README.md and SETUP.md still match the behavior.

## Release process

1. Move the `Unreleased` entries in CHANGELOG.md under a `## X.Y.Z` heading.
2. Bump `version` in `package.json` and `package-lock.json`.
3. Commit as `Release OpenCode Factory vX.Y.Z`, with a one-paragraph summary.
4. Tag `vX.Y.Z` and push the tag when the user asks.
5. Add a line to the survey's history and bump its "Surveyed at".

Versioning: a minor bump for new features or a changed tool or CLI contract; a patch for fixes only.

## Roadmap

The reviewer pilot keeps Factory as the only dispatcher. Phase skills use test-first checks where practical and compare behavior with the approved plan before judging maintainability. An explicit local `OpenSpec:` reference can supply scenarios. The [offline reviewer benchmark](../bench/README.md#evaluate-reviewers-offline) separates synthetic controls from historical comparisons. Compare confirmed incremental catches, false blocks, human effort and cost on matched changes before replacing a reviewer. No live winner has been established.

| Phase | Goal | Status |
|---|---|---|
| 1. Session runner | Each phase runs as its own OpenCode session under a hidden phase agent with enforced permissions; outcomes through tools; JSON event logs | Done in 0.10.0 |
| 2. Ship stage | Slice 1 (0.11.0): a finished epic pushes its branch, opens a PR, and turns on GitHub auto-merge when the base requires checks. Slice 2 (0.14.0): under `autoApprove`, a failing check or a conflict on the PR becomes a fix child on the epic, which lands and re-pushes, at most `ship.fixAttempts` rounds. Before each push, and when GitHub reports the PR behind or conflicting, the latest base is merged into the epic branch in the integration worktree and gated on `integrate`; only a real conflict or a failing combined check needs a fix round. Slice 3 (0.16.0): under `autoApprove`, new unresolved review threads from collaborators become one fix child per pass, sharing `ship.fixAttempts`. Slice 4 (0.16.0): a single issue builds in its own worktree on `factory/<issue>` and ships on review approval through the same code and guards as an epic; its PR is read by `factory run` and the daemon, and the issue closes when it merges | Done |
| 3. Host integration | OpenCode automations for the daemon, push notifications for approvals, OpenCode's worktree domain for epic builds | Planned |
| 4. Metrics | Live run activity (done in 0.10.0). `factory stats` and `GET /api/v1/stats`: run counts by result, durations, cost, attempts, rework, lead time, and flow per phase and day (done in 0.15.0). The console Insights screen and the Now status bar read it (done in 0.15.0) | Done |
| 5. Console actions | Console phase 2: approve and reject from the console, and an OpenCode bridge for the run transcript, permission replies, and interrupt. Approvals designed in `docs/CONSOLE-APPROVALS.md` (terminal code and session; passkey as fallback). The server side, `factory serve --approvals` with the approver session and decide endpoint, landed in 0.16.0; the console UI (lock chip, unlock, confirm dialog, Approve and Reject on Now and Flow, channel on Activity and the issue timeline) landed in 0.17.0, with a Playwright test for unlock and approve. Next: the OpenCode bridge | In progress |
| 6. Console usage and launcher | Console phase 3: usage and cost views and an events view are built (Insights and Activity, 0.15.0). Next: a launcher that opens a run's session in OpenCode desktop | In progress |
| 7. Console redesign | Six operator destinations (Now, Flow, Runs, Ship, Insights, Activity), a run trace, an epic wave diagram, notifications, and a Playwright smoke test. Design in `docs/CONSOLE-REDESIGN.md` | Done in 0.15.0 |
| 8. Sandbox | An OS boundary around each phase run: bubblewrap on Linux first (optional `sandbox: "bwrap"`, 0.16.0). In 0.17.0: runs can move only their own branch ref, `test`, `integrate`, and `holdout` run under bwrap with no network, a `container` mode (Docker or Podman, not yet run against a real engine), and per-run resource `limits`. Next: provider-only network (of-gci.3). Design in `docs/SANDBOX.md` | In progress |
| 9. Overnight runs | `factory over9`: an unattended queue of planned epics with a deadline and a morning report. Next: a cost limit, and starting it from OpenCode | Built, unreleased; not yet run against real agents |

## Mastra Factory alignment

See [operator attention and recovery](MASTRA-ALIGNMENT.md) (Beads `of-l0b`). CLI, API and Console share attention decisions. The first part of item 5, read-only inspection of recorded OpenCode session metadata, is available in Runs. Live permission replies and interrupts remain future work. OpenCode remains the runtime.

## Delivery reliability (v0.19.0)

Output qualification is rolling out in stages. Offline controls and role-specific guidance come first. Bug proof at handoff is opt-in, with shadow counts in Insights before local enforcement. Compare active human effort and missed defects on matched work before expanding enforcement. Neither approval latency nor a passing benchmark measures recipient effort.

The current changes add recovery records, scoped approval, isolated bug proof, worktree ownership checks, scheduler admission checks, bounded PR observation and offline grading controls. The serial integration queue remains the default. In the two-epic simulation, prioritizing waiting merges increased build wait at every tested capacity. Do not enable that policy or speculative merging without evidence from representative workloads. Live model replay, Windows and Linux integration coverage, and observed delivery outcomes remain release gates.

## Improvement backlog

Ranked by value for cost. Size is S (under a day), M (a few days), or L (a week or more). Move an item to the roadmap when it is scheduled, and delete it when it lands.

| # | Item | Why | Size |
|---|---|---|---|
| 2 | Run the skill routing replays in `SKILL-ROUTING-REPLAYS.md` against a model | Routing text is checked only by string invariants | M |
| 6 | A bench run in CI on a schedule, with a token budget | The benchmark is the only check of model judgment, and nobody runs it regularly. Built (`bench.yml`, budget guard, baseline compare); done when one dispatch runs green and `bench/baseline.json` is committed | S |
| 7 | Console phase 2: approvals and the OpenCode bridge (run transcript, permission reply, interrupt) | The console is the board and can decide approvals after an unlock (unreleased); the OpenCode bridge is not built | L |
| 8 | Console phase 3: an OpenCode desktop launcher for a run's session | Cost and events now have screens; the session still opens only by copying `opencode --session` | S |

## Decision log

Decisions that shape the code, newest first. Add one when a choice would surprise a new maintainer.

| Date | Decision | Reason |
|---|---|---|
| 2027-01-02 | A child that asks to be replanned, or whose text is too thin, gets its own planning phase before it is built; a child with no description waits for a person | A builder that guesses the scope wastes a build and a review. The planning run is the cheap place to settle it, and replans stay bounded |
| 2027-01-02 | Reviewer probes (`reviewChecks`) and resumed builders (`resumeBuilder`) are built but off by default, until a measured comparison shows they help | Each changes what a reviewer or builder can see or do. Neither has been measured yet |
| 2026-12-31 | Lighter sessions: Factory agent details move to on-demand skills, harness library tools become `factory` commands only, phases can use different models, and `review: "risky"` can skip review for small changes but stays off by default | Every model call resends the prompt, and each child costs a build and a review session. Skipping review removes a safety check from unattended merges, so a person must choose it |
| 2027-01-02 | Factory can run a committed `verify` command on an epic child before its review. It is opt-in, separate from `integrate`, and has its own failure limit | A review of code that fails the project's checks is wasted, and the builder's claim that they pass is not proof. `integrate` must still judge the merged result, and may be too slow to run twice |
| 2027-01-02 | Beads means beads_rust (`br`); the Dolt-based `bd` is no longer supported | The user chose it. One tracker CLI keeps one wrapper and one set of claim rules |
| 2026-12-31 | Linear is an alternative tracker behind the `AutoBeads` interface, read and written directly through its API with a key. No import into Beads. Issues are Done only when the pull request merges, and `ship` is required | The user plans in Linear and wants one copy. Background runs have no signed-in MCP session. Landing on an epic branch is not delivery, and other milestones may depend on it |
| 2026-12-31 | `factory over9` supervises epics serially through the existing epic automation, only under committed `autoApprove`, and parks whatever needs a person instead of deciding it | The night should not add a second scheduler or a second trust policy. Serial epics share the same run slots anyway, and a later epic can start from what an earlier one shipped |
| 2026-12-20 | The phase-run sandbox wraps the whole `opencode run` process in bubblewrap (`sandbox: "bwrap"`, Linux and WSL2 first; other platforms fall back to `none` with a warning), with a read-only root, an empty `$HOME`, a per-run OpenCode store, and `.git/factory` hidden. Reports, plans, verdicts, and receipts reach Factory through a per-run Unix-socket channel served by `runPhase` with a bearer token, not by file writes. Network goes from `full` to a provider-only CONNECT proxy later | Wrapping only the shell tool leaves the file tools and plugin open. A hidden state directory is what makes the tamper ledger and the hash chain hold against a determined agent, and the channel keeps reporting working. A per-run store removes the SQLite lock with parallel runs. bwrap needs no daemon and works on this machine; the proxy needs a real-host proof first. Design: `docs/SANDBOX.md` |
| 2026-12-20 | Console approvals confirm with a one-time code that `factory serve` prints only to its own terminal, typed into the console once per serve session (in-memory session, HttpOnly SameSite cookie, CSRF, per-decision typed issue ID, loopback only, refused while a run for the issue is active). Passkey (WebAuthn) is the later fallback. No approver secret is kept on disk. Design in `docs/CONSOLE-APPROVALS.md` | The API token is a same-user file, so any endpoint guarded by it, or by another file, lets an agent approve itself. The code exists only on the person's terminal and in `serve` memory, so a headless agent with a shell cannot read it. It needs no new dependency. Until the sandbox lands, an agent that runs Factory's own writer under its own pty is still a risk, as it is for `factory approve` today |
| 2026-12-20 | The Factory Console is the default board. `factory serve` serves only the `/api/v1` API; the built-in board pages, their form actions, the settings editor, and the old `/api/board`, `/api/stream`, `/api/log` routes are removed | One board to maintain and one UI to improve; the Console already reads the API. Approvals stay in the terminal until Console phase 2 adds actions |
| 2026-12-20 | The console is organized as six destinations (Now, Flow, Runs, Ship, Insights, Activity) with a drill path from fleet to epic to issue to run to step; Board and the Epics list became Flow; charts use `@mantine/charts` | A person watching a factory asks five questions the admin lists did not answer. Design: `docs/CONSOLE-REDESIGN.md` |
| 2026-12-19 | Before every push, Factory merges the fetched base into `factory/<epic>` in the integration worktree, gated on `setup` and `integrate`, in every mode (not only `autoApprove`); a conflict or failing check on that merge goes to a fix round or a person | Epics branch off the base when the plan is approved, so parallel epics conflicted on GitHub and a base that requires up-to-date branches held auto-merge forever. A clean, passing base merge is what GitHub's "Update branch" does and needs no review; Factory still never pushes or moves the base |
| 2026-12-19 | A failing check or conflict on a full-auto epic's PR becomes a new child issue of the epic, built off `factory/<epic>` and landed through the merge queue, bounded by `ship.fixAttempts` (not `maxMergeAttempts`); only `autoApprove` epics do it | No existing child owns a CI or base-branch failure. A new child reuses the worktree, review, and `integrate` gate unchanged, and leaves a Beads record of the round. A separate bound keeps PR fixes apart from local merge retries. Without `autoApprove` a person approved only the plan, not unreviewed fixes |
| 2026-12-19 | Shipping uses `gh` and GitHub auto-merge, gated on the base branch requiring status checks; approving the epic plan approves shipping it, and the plan text says so | GitHub enforces the merge rules, so Factory never merges by itself. Without required checks `gh pr merge --auto` merges at once, which would skip CI |
| 2026-12-19 | Factory Console lives in `console/` as an npm workspace run by Turborepo; the plugin stays at the root because npm cannot install a git subdirectory; the two-dependency rule covers the plugin package, not `console/` | The plugin installs from `github:tuanpep/opencode-factory`, so `package.json` must stay at the root. The console is a separate Next.js app that reads only the `/api/v1` API |
| 2026-12-19 | OpenCode is the core harness. The `{ command }` runner is secondary | One runtime gives enforced permissions, sessions, and events instead of hand-rolled ones |
| 2026-12-19 | Phase agents get deny-all profiles, opened per phase | Read-only triage and review were enforced only by instruction |
| 2026-12-19 | Harness compose needs edit rows with verdicts (Harness²) | Adopting an edit without evidence that it helped let noise into the library |
| 2026-12-17 | V2 entry through `Plugin.define` | OpenCode V2 server plugins load that shape |
| 2026-12-08 | Commit `dist/`; no install-time build | OpenCode's embedded npm cannot build from GitHub |
| 2026-12-08 | A standalone `factory` command beside the plugin | The board, daemon, and web board must run without an open OpenCode session |
| 2026-12-07 | Ownership records for installed assets | A refresh must never overwrite a file the user changed |
| 2026-12-04 | Rename to opencode-factory; Beads for local intake | The project became one factory path from issue to proven fix |
| 2026-09 | OpenCode only; Claude Code support dropped | Narrowed the project to one host and a configurable, injected workflow |

## Health signals

Recheck these at each release. A sudden change is a reason to look closer.

| Signal | At 2026-12-21 | How to measure |
|---|---|---|
| Tests | 374 (363 pass, 11 opt-in skipped); console 319 in 49 files | `npm run check`, `npm run console:check` |
| Source lines | 13,848 (core 11,649, adapters 1,032) | `wc -l src/*.ts src/*/*.ts src/*/*/*.ts` |
| Largest module | `web.ts`, 697 lines (`auto.ts` split into `auto/*`, 178 to 488 lines each) | same |
| Runtime dependencies | 2 | `package.json` |
| Shipped skills | 13 pstack, 3 thermos, 13 workflow | `ls */skills` |
| Real-host coverage | OpenCode 2.4.6 and 2.6.4, beads_rust 0.7.6 | `opencode-host` CI job |

## Updating this profile

- After each release: update the health signals, the roadmap status, and the date at the top.
- When a roadmap phase or backlog item lands: mark it done or delete it, and add a decision row if the design was a real choice.
- When the user states a new goal or constraint: change the vision or decision rules, and say why in the commit.
- Keep facts about the code in the survey. If a line here describes how something works rather than why or what next, move it there.
