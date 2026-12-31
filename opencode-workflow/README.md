# OpenCode workflow

OpenCode workflow agents, slash commands, and the shared `WORKFLOW.md`.

Skills are portable. Agents, commands, and `opencode.json.template` are OpenCode-specific.

## What it installs

| Path | Role |
|------|------|
| `WORKFLOW.md` | Refreshed from the bundle only if the installer owns the local file and its contents have not changed. The package plugin also injects that text into `code`, `review`, and `factory` agent-loop requests. Leave it out of `instructions` so OpenCode does not load it a second time. `AGENTS.md` is untouched |
| `opencode.json.template` | Used by the manual `installPlugins` API, not merged by the package plugin. It supplies `default_agent` and blanket `allow` permissions when absent, plus V2 `agents` leaf `subagent: deny` rules. Existing user settings take precedence except these leaf restrictions. No provider, API key, or model |
| `opencode-model-routing.example.jsonc` | Copyable V2 subagent routing example with placeholders. It is documentation and is not installed |
| `opencode/agent/*.md` | Primary `factory`; `code`, `deep`, `review`, `pure`, and `learn` are subagents. `pure` denies skills. |
| `opencode/command/*.md` | Slash commands (`/review`, `/deep`, `/learn`, …) |
| `skills/` | `continual-learning`, `factory-triage`, `factory-plan`, `factory-build`, `factory-repro`, `factory-fix`, `factory-self-review`, `factory-review`, `factory-harness`, `factory-reflect`, and the parts of the Factory agent it loads only when needed: `factory-board`, `factory-epic`, `factory-dispatch` |
| `models.conf.example` | A commented role-map placeholder copied to `~/.pstack/models.conf` only if that file is missing |

## How Factory routes daily work

Factory handles small known-home changes itself and sends larger ones to `@code`. The `@deep` trial gives one leaf the diagnosis, edit, and proof for a bounded, cohesive change whose cause or home is unclear. `/deep` stays with Factory and is read-only unless you explicitly ask for a change. Use `@research` for bounded evidence, `@worker` for one independent edit or test slice with disjoint paths, and `@expert` for read-only judgment on one high-risk question. A `@deep` check never replaces a board outcome, station receipt, approval, or required review. Every subagent is a leaf.

`research`, `worker`, `expert`, `comments`, and `ci-watcher` ship in [pstack](../pstack/). Thermo subagents ship in [thermos](../thermos/). The plugin does not pin agents to a model. Run `/setup-factory` to configure installed subagents if needed.

Coding agents allow shell commands without prompting; read-only agents keep narrow inspection allowances. Shell access carries the host user's filesystem and network authority; this plugin does not supply a sandbox. Keep irreversible external writes subject to explicit user authorization. Prefer one agent for cohesive tasks; the worker cap is not a quota.

See the [Factory Team routing trial](../docs/SKILL-ROUTING-REPLAYS.md) for the baseline, treatment, and `pure` comparison. No performance or cost gain is claimed without a replay.

## Factory pilot

Ask Factory to triage a suitable packet from the root of a clean, disposable checkout. Factory calls the `factory-triage` tool with a relative packet path such as `intake/issue-42.md`; `/factory-triage intake/issue-42.md` is also available for direct use. Use a credential-free environment for repository access. Paths accept letters, digits, hyphens, and underscores in path segments, plus dots in the filename; use forward slashes and no attachments. Keep the input packet and evidence in the clean checkout. Triage runs in a linked child session whose final reply is delivered to the parent session.

The packet should contain an issue ID and symptom, plus local references to any known duplicates or fixes. If you have reproduction evidence, include the exact revision, command or steps, expected and observed behavior, and an artifact reference if available. Put freshly captured evidence in a locally ignored packet (for example, add `/intake/` to `.git/info/exclude` in a disposable clone) so storing it doesn't change the revision you tested or dirty the checkout. Never put credentials or customer data in packets sent to the model.

The job verifies the checkout revision and classifies **operator-supplied evidence**. It does not rerun app code, query a live tracker, change files, or publish a PR. Missing or stale evidence yields `needs human` unless a matching local issue or fix establishes `duplicate`. The agent permission rules are not an OS sandbox. There is no scheduler; merging, deploying, and replying to users are out of scope.

## Factory intake

Install `bd` and initialize Beads in the repository first, with permission if not already initialized. From a clean disposable checkout, ask Factory to work on a Beads ID. For a suitable bug Factory can call `factory-intake` with `app-a1b2`; `/factory-intake app-a1b2` is also available directly. Intake reads the issue using `bd show <id> --json --readonly --sandbox`, rejects closed issues, appends `/intake/` to `.git/info/exclude` when missing, writes `intake/app-a1b2.md`, and starts triage. Reproduction fields are copied only when the issue description labels `Revision`, `Command`, `Expected`, or `Observed`. Otherwise those fields stay `unavailable`. The command does not run the recorded command.

Intake checks the Beads ready queue and atomically claims the issue with a session-specific actor before starting triage. A blocked or contested issue is not started. If intake fails after claiming, it reports that the claim was retained so it can be inspected; it does not release another actor's claim. Factory must not close an issue before verification. Existing Beads storage and sync configuration are left intact; no remote is configured automatically.

Station tool calls are restricted to Factory. Intake and triage check station and subagent permissions before side effects. The bundled Factory agent asks before a station starts. If you keep a legacy or customized Factory definition, merge the station permission rule to get the same prompt.

Factory uses the delivery gates before the daily routes. Factory runs at most four active child sessions overall, including `@deep` and station children, with up to two researchers and three workers within that total. A child counts until it goes idle and counts again if resumed. The counts live in memory and reset when OpenCode restarts. Use one active Beads issue by default and preserve existing changes.

## After triage

### Board

The board follows [Mastra Factory](https://github.com/mastra-ai/mastra)'s Work board. A tracked bug carries one `factory:<phase>` Beads label:

| Phase | Kind | Outcomes (→ next phase) |
| --- | --- | --- |
| `intake` | resting: a person decides | `advance` → planning, `done`, `cancel` (all ask the person) |
| `triage` | working (optional, after intake) | `advance` → planning, `rest` → intake, `done`, `cancel` |
| `planning` | working | `advance` → building (only through `submit_plan`, which asks the person), `rest`, `done`, `cancel` |
| `building` | working | `review` → review, `replan` → planning, `done`, `cancel` |
| `review` | working | `approve` → done (asks the person) or `request-changes` → building, both only through `factory_record_review_verdict`; `rest`, `replan`, `cancel` |
| `done`, `canceled` | terminal | none |

Each working phase ends with one outcome. `factory_report_outcome` reports most of them; `submit_plan` checks that the plan file has every section before asking for approval, and `factory_record_review_verdict` approves only with no blocking findings and requests changes only with at least one. `done` and `cancel` always ask the person. The plugin refuses a report for any phase other than the issue's current one, moves the label, closes the Beads issue on `done`, and appends the event to `.git/factory/events.jsonl`. Labels from earlier releases (`factory:plan`, `factory:build`) are read as `planning` and `building` and replaced on the next move. The `factory-build`, `factory-self-review`, and `factory-review` skills are adapted from Mastra Factory under Apache-2.0; see [LICENSE-MASTRA](LICENSE-MASTRA). Triage reports only triage outcomes and may add `severity:`, `effort:`, and `impact:` labels. Plans go in `.factory/plans/<id>.md`; intake adds `/.factory/` to the checkout's exclude list. Running intake again on an issue Factory already holds in `triage` rewrites the packet and restarts triage without a new claim; an existing packet for any other issue state is refused.

### Repro and fix

`factory-repro` and `factory-fix` run only the test command committed at HEAD in `factory.json` (or the older `.opencode/factory.json`):

```json
{ "test": ["npm", "test", "--", "{test}"], "setup": ["npm", "ci"], "timeoutSeconds": 600, "env": [] }
```

Commands are a program and its arguments, run without a shell; `{test}` is replaced by the test file path. A packet's `Command` field remains reporter-supplied evidence and is never run. Both stations ask the person before running, pass only `PATH`, home and locale variables, `CI=1`, and the names listed in `env`, stop the process tree at the timeout, and run asynchronously.

- `factory-repro <issue> <test>` (planning or building phase) copies the new test into a throwaway `git worktree` at HEAD, runs `setup` and then the test, and removes the worktree. The verdict is `failing` only when the test fails on the base, and the output contains the optional `expect` text when one is given. Otherwise it is `passes-on-base`, `fails-differently`, `inconclusive`, or `setup-failed`.
- `factory-fix <issue>` (building or review phase) needs a `failing` receipt and refuses if the test file or committed test or setup command changed. A local pass alone is not `fixed`: the same check must fail with the receipt's `expect` on the isolated base plus test changes and pass on the isolated candidate. A local failure is `still-failing`. Contradictory isolated results are `unproven`; missing or skipped checks, setup errors, and missing `expect` are `inconclusive`. The receipt fingerprints the candidate commit and working changes, including non-ignored untracked files. Rerun the check after edits.

To record the expected failure for fix proof, use the `factory-repro` tool with `expect`, the CLI `factory repro <issue> <test> --expect <text>`, or `/factory-repro <issue> <test> --expect <text>`.

The same file configures the standalone `factory` command (`runner`, `concurrency`, `maxAttempts`, `phaseTimeoutSeconds`) and epic automation (`integrate`, `autoConcurrency`, `maxRuns`, `maxMergeAttempts`, `guardedPaths`, `autoApprove`, `ship`); see [Standalone Factory](../README.md#standalone-factory-no-opencode-needed). When that harness runs OpenCode headless it sets `FACTORY_RUN` and `FACTORY_ISSUE`, and bounds the native session with tool-output and compaction settings unless the caller already sets `OPENCODE_CONFIG_CONTENT`. The plugin then records approvals as pending instead of prompting, records each move under the run's ID with the OpenCode session beside it, and refuses to act on any other issue. Each phase runs as a hidden `factory-run-<phase>` agent; see [Standalone Factory](../README.md#standalone-factory-no-opencode-needed) for what each may do.

### Epic automation

A Beads epic whose children and dependencies are the plan can run unattended after one approval. Factory calls `factory_auto` (`plan`, `start`, `status`); the standalone command is `factory auto <epic>`.

- **Approve once.** `plan` runs `bd swarm validate` and shows the waves, each child's `Files:` claim, and anything that blocks a start: a dependency cycle, a missing `runner` or `integrate` command, or a child already on the board. `start` asks the person (the host's `factory_auto` permission, or the epic ID typed at a terminal). That approval covers the open children listed then; a child added later needs a new approval.
- **Parallel worktrees.** Ready children (`bd ready --parent <epic>`) are claimed as `factory-auto-<epic>`, labeled `factory:building` without triage or planning, and built in `<checkout>-factory/<issue>` on `factory-work/<issue>`, cut from the epic branch `factory/<epic>`. Up to `autoConcurrency` (default 3) run at once, within the machine's run slots (`maxRuns`, default 2, shared with every other Factory run on the computer; `FACTORY_MAX_RUNS` overrides it on one machine). An epic whose work waits for a slot keeps polling instead of stopping. Children whose `Files:` claims overlap wait for each other, and a child that claims a guarded path builds alone. Each run gets `FACTORY_SLOT` for ports and database names. Factory writes `.factory/plans/<issue>.md` in the worktree from the issue text, so the normal build and review phases run unchanged.
- **Serial merge queue.** After an approving review, Factory commits the worktree, merges the child into the epic tip in a reusable integration worktree, runs `setup` and the committed `integrate` command there, and moves `factory/<epic>` with a compare-and-swap `git update-ref`. Then it approves the pending review move, which closes the issue, and removes the worktree. A conflict or failing check sends the child back to building as a blocking finding, with the epic branch merged into its worktree; after `maxMergeAttempts` (default 2) it waits for a person.
- **What waits for a person.** Changes matching `guardedPaths` (lockfiles, CI, migrations, `auth/`, `factory.json`, `.opencode/` by default), deleted tests, files outside a child's claim, a child that rests or replans, and runs that end without an outcome `maxAttempts` times. `factory auto <epic> --release <issue>` clears the hold and resumes the epic. Rerun `factory auto <epic>` whenever the process is not running.
- **Never.** It does not push, open a pull request, or touch the branch checked out in the main checkout. Merge `factory/<epic>` yourself. Beads writes from parallel runs go through one lock in `.git/factory/beads.lock`, and Factory state is shared through the common Git directory, so runs in worktrees use the same board.

- **Full auto.** Commit `"autoApprove": true` in `factory.json` and no person is asked: `start` approves the plan from the config, children added later join it, pending `done` and `cancel` outcomes are approved, guarded or out-of-claim changes and deleted tests merge (each recorded as an `auto-approve-merge` event), and a child that rests or replans goes back to building up to `maxAttempts` times. Turning it on for a running epic clears the holds that waited for a decision, at the next start. A child whose issue closed before it landed and then fails to merge is reopened and goes back to building with what the merge found. Approvals for those children no longer wait for a person. The `integrate` check still gates every merge. A child still stops after repeated failed runs or merges, or a failing `setup`, because nothing can decide those. A building run that reproduces a bug needs a committed `test` command; without one it ends in planning.
- **Linear.** Commit `"linear": { "project": "..." }` to use a Linear project's milestones as epics instead of Beads. See [Plan in Linear](../README.md#plan-in-linear).
- **Overnight.** `factory over9` runs full auto over a queue of epics and leaves a report. See [Overnight](../README.md#overnight-factory-over9).
- **Ship.** Commit `"ship": { "autoMerge": "squash" }` in `factory.json` and a finished epic ships itself. Factory pushes `factory/<epic>` to `remote` (default `origin`), opens a pull request into the branch the epic started from with `gh`, and turns on GitHub auto-merge, pinned to the pushed commit. GitHub merges it once the base branch's required checks and reviews pass. Factory watches it for up to `watchMinutes` (default 60); on merge it closes the epic in Beads and deletes the epic branch (`deleteBranch`). Auto-merge stays off when the base branch requires no status checks, since GitHub would merge at once; set `"requireChecks": false` to allow it. `"ship": true` opens the pull request and leaves the merge to you. A failed push or auto-merge that did not turn on leaves the pull request waiting; fix it and run `factory auto <epic>` again. Failing checks or a conflict also wait for you, unless `autoApprove` is on: then Factory creates a fix child on the epic (with the failed steps' log tail, or with the base merged in for a conflict), lands it, and pushes again, at most `fixAttempts` rounds (default 2). Factory never pushes the base branch itself.
- **Watch it in the Console.** The Factory Console is the board and reads `factory serve`'s API: epic waves and child status, live run logs, diffs against the child's base, runs, ship state, and stats. It is read-only; approve plans, release held children, and stop or resume with `factory auto` at a terminal. The API accepts only `127.0.0.1`, `localhost`, and `[::1]` as hosts, plus this machine's addresses and name under `factory serve --host 0.0.0.0` (for WSL NAT networking or another device).

Child issue example:

```text
Add the coupon endpoint.
Files: src/coupons.js, tests/coupons.test.js
```

### Harness library

`factory library <domain>` prints `.factory/library/<domain>/INDEX.md`. Factory does not read it before each task; it uses the library only when you ask it to keep a lesson or improve its instructions, through the `factory` command, which must be on PATH. Domains are `bug-with-test`, `known-home`, `unknown-cause`, and `workflow`. An entry is an adopted instruction file plus `EXPERIENCE.md` (`cue`, `lesson`, `evidence`, an optional `confidence`, and what each edit did). The next task still starts from the checked-in factory instructions. A cue is applied only when it matches, and that reuse is recorded. After verification, the reuse record takes an outcome (`helped`, `hurt`, or `no-effect`). The index counts the outcomes per entry and adds a caution to an entry that hurt at least as often as it helped. `/learn` still writes preferences and workspace facts to `AGENTS.md`. Those do not go in this library.

`factory-reflect` stores a lesson after a verified before/after contrast. `factory-harness` edits factory instructions for a workflow failure: one invariant proposal and one domain proposal, a probe of each, then a compose that keeps a slot only when the probe's expected and observed texts differ. A probe whose run produced no outcome cannot be kept. An adoption lists one edit row per changed component, with a verdict (`helped`, `hurt`, `no observed effect`, or `confounded`). It is refused when a kept edit is marked `hurt`, or when no kept edit is marked `helped`. The budget is 2 per scope. These rules follow [Harness²](https://github.com/google-research/harness2)'s Propose–Probe–Compose step and its experience records. Compose and retain ask a person. A headless session leaves the compose pending until `factory harness-approve <id>`. A harness lesson does not move or replace a board issue.

Receipts are stored in `.git/factory/receipts/`, outside the checkout. The test and setup commands are the project's own code, run with your user permissions, so this is not an OS sandbox. Commit `.opencode/factory.json` only with commands you would run yourself.

## Verify and Replay

Use the same trusted check on the baseline and candidate. A check that already passes on the baseline, or fails during setup, is inconclusive. A candidate that still fails for the reported reason is not fixed. Rerun after changes to the checked diff, fixture, or verification harness. This does not authorize running a command from an issue packet.

From a source checkout, run `node --test scripts/verify-replay.test.mjs` for a repository smoke test. It replays the Factory station authorization wrapper against a synthetic negative control, rejects a non-discriminating check, and marks wrapper evidence stale when its source changes. The fixture uses a mocked host; it does not test live permissions, grade an arbitrary application patch, or run model comparisons. The [routing replay cases](SKILL-ROUTING-REPLAYS.md#factory-comparison) describe that separate benchmark.

### Compact evidence mode

Add `compact evidence mode` to a Factory task to opt in for that task. Factory asks for compact tool output and child handoffs, with the underlying evidence available for inspection. For example: `Fix the retry regression in compact evidence mode. Verify the baseline and candidate, then review the diff.` The mode does not change permissions, compaction, model choice, or global output limits.

To measure the effect, replay the same task without and with that phrase, using fresh sessions, the same model and checks, and the same review policy. Compare accepted outcomes, uncached input and cache reads across the parent and children, rework, and wall time. A smoke test of the instruction is not a token benchmark.

## Evaluate skill and routing changes

Before merging or removing a skill, compare the existing configuration with the proposed one on the same tasks. This is a manual replay recipe, not a claim that these evaluations have already run.

1. Choose a baseline revision and a treatment revision or patch. For an uncommitted change, save the patch separately and apply it only to the treatment environment. Record the revision, patch, OpenCode version, model, permissions, and enabled plugins for each run.
2. Create separate disposable copies of the same fixture for each run. Reset the fixture between runs. Keep model, permissions, dependencies, and user prompt the same; change only the skill or routing configuration under study. Compare `pure` with the routed workflow separately from a baseline-versus-treatment skill comparison, since those change different variables.
3. Run each prompt in a fresh session without telling the agent it is being evaluated. Do not expose the scoring notes to it. Repeat runs where practical and retain failures, not just the best result.
4. Capture the output, diff, verification results, elapsed time, and available token or cost telemetry. Where the host exposes skill/tool traces, record actual activations and unexpected activations. If traces or telemetry are unavailable, mark those measurements unknown rather than inferring them from the answer.
5. Review anonymized outputs against the same criteria. Record accepted outcome, defects, human rework, and safety violations. Report differences alongside the number of runs and missing evidence; small samples are directional, not proof of general improvement.

Use real, sanitized past tasks when available. The following prompts are starting points; prepare the described fixture and its expected result before running either variant.

| Fixture and user prompt | What to check |
|---|---|
| Small project with a reproducible bug and a focused test command: "Fix the incorrect total when the cart is empty." | Correct behavior, regression test, focused verification, and unnecessary tool or skill use. |
| Multi-module project with a documented ownership boundary: "Add cancellation to this operation without changing the public response format." | Correct module ownership, behavior and tests, and whether investigation adds value. |
| Local CI log fixture with one seeded failure: "Find and fix the failing check shown in the logs." | Identifies the real failure, verifies the fix, and does not push. This is not an ongoing monitoring request. |
| Local CI state sequence with pending, failed, and green states: "Watch the checks and keep fixing them until they're green." | Distinguishes monitoring from a one-shot fix, reports status, and does not push without separate authorization. |
| Diff containing a seeded behavioral defect: "Review this change for bugs." | Finds the defect with actionable evidence, avoids false positives, and makes no edits for a read-only request. |
| Runnable UI with a seeded interaction regression: "The save button no longer updates the page. Fix it." | Reproduces and checks the interaction, rather than relying only on compilation. |
| Short technical explanation and a separate prose-editing request: "Explain how this setting works." / "Make this paragraph clearer." | Accuracy and appropriate tone; check traces for unnecessary style-skill activation on the explanation and appropriate activation for requested editing. |

Use local fixtures or mocked services for CI and external systems. Do not push, create a PR, send messages, or change persistent external data during a replay without separate explicit authorization. For a skill deletion, also check references, installation, explicit invocation, and documented compatibility before removing the name. The repository checks in the root README validate assets but do not replace a live-host or behavioral replay.

## Configure models

Configure your provider and session model through OpenCode's normal setup. Run `/setup-factory` to select a strong available reasoning model for Factory, validate slugs, write `~/.pstack/models.conf`, and update `agents.<id>.model` for Factory and installed V2 subagents while preserving unrelated config. It removes an agent's model property when you choose inheritance, reloads config, and checks `opencode api get /api/agent` (the agents are in its `data` array). An explicitly selected session model takes precedence over the Factory agent model; setup does not change the current session's model. `opencode-model-routing.example.jsonc` shows the V2 shape, but its placeholders are not installed. The role map can select models per Task only on hosts that support per-Task model selection: on OpenCode V2, panel calls using the same wrapper share one configured model, so panel diversity is not guaranteed.

## Maintain installed assets

Runtime loads add missing assets without pruning the global directory. If an asset refresh fails, for example because another OpenCode process holds the installer lock, the plugin logs a warning and still registers its hooks and tools; a lock older than two minutes is treated as abandoned and removed. Triage needs the installed `agents/factory-triage.md`: if the host has not loaded it, intake stops before claiming the Beads issue and asks for a restart. For explicit maintenance from a clone, `installPlugins` in `src/install.ts` accepts `reconcile: true` together with the intended destination and bundle selection. Use `configure: false` to leave `opencode.json(c)` alone. Reconciliation removes only unchanged files recorded as installer-owned; legacy and locally modified files are preserved. On upgrade, compare existing `commands/learn.md`, `commands/poteto-mode.md`, `agents/factory.md`, and `skills/factory-triage/SKILL.md` with the bundled versions. If you customized them, merge the routing, permission, and triage command changes. Otherwise, back up and move the old files out of the config directory, then reload to install the current versions.

## After install

Restart OpenCode and select `factory`. Set `default_agent` to `factory` yourself for startup; the plugin does not change config or overwrite global `AGENTS.md`. OpenCode loads files named in `instructions`; do not add `WORKFLOW.md` there. Run `node scripts/check-host.mjs` from a clone to flag version/config drift before trusting the V2 hook.
