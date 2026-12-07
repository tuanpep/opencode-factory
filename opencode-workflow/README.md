# OpenCode workflow

OpenCode workflow agents (`code`, `deep`, `review`, `factory`, `pure`), slash commands, `WORKFLOW.md`, `/compat`, and `/learn`.

Skills are portable. Agents, commands, and `opencode.json.template` are OpenCode-specific.

For primary documentation and the evidence behind the routing, context, permission, and evaluation choices, see [research sources](RESEARCH-SOURCES.md). This reference is for maintainers; it is not injected into agent sessions.

## What it installs

| Path | Role |
|------|------|
| `WORKFLOW.md` | Refreshed from the bundle only if the installer owns the local file and its contents have not changed. The package plugin also injects that text into `code`, `deep`, `review`, and `factory` agent-loop requests. Leave it out of `instructions` so OpenCode does not load it a second time. `AGENTS.md` is untouched |
| `opencode.json.template` | Used by the manual `installPlugins` API, not merged by the package plugin. It supplies `default_agent` and blanket `allow` permissions when absent, plus V2 `agents` leaf `subagent: deny` rules. Existing user settings take precedence except these leaf restrictions. No provider, API key, or model |
| `opencode-model-routing.example.jsonc` | Copyable V2 subagent routing example with placeholders. It is documentation and is not installed |
| `opencode/agent/*.md` | Primary `factory`; `code`, `deep`, `review`, `pure`, the compatibility reviewers, and `learn` are subagents. `pure` denies skills. `factory` delegates edits |
| `opencode/command/*.md` | Slash commands (`/review`, `/deep`, `/compat`, `/learn`, …) |
| `skills/` | `check-agent-compatibility`, `continual-learning`, `factory-triage`, `factory-repro`, `factory-fix` |
| `models.conf.example` | A commented role-map placeholder copied to `~/.pstack/models.conf` only if that file is missing |

Pstack ships Task targets in [pstack](../pstack/): `research` for read-only evidence, `worker` for one implementation or test slice, and `expert` for one high-risk judgment. Those three are leaves and cannot spawn further agents. Factory dispatches them as needed. The plugin does not pin these to a vendor or model. Run `/setup-factory` after install to configure installed subagents. `comments` and `ci-watcher` ship in pstack. Thermo subagents ship in [thermos](../thermos/).

Coding agents allow shell commands without prompting; read-only agents keep narrow inspection allowances. Shell access carries the host user's filesystem and network authority; this plugin does not supply a sandbox. Keep irreversible external writes subject to explicit user authorization. Prefer one agent for cohesive tasks; the worker cap is not a quota.

To measure routing changes, replay representative past tasks with `pure` (single agent) and the routed workflow. Track accepted outcomes, wall time, model cost, rework, and verification failures. No performance or cost gain is claimed without a comparison.

## Factory pilot

Ask Factory to triage a suitable packet from the root of a clean, disposable checkout. Factory calls the `factory-triage` tool with a relative packet path such as `intake/issue-42.md`; `/factory-triage intake/issue-42.md` is also available for direct use. Use a credential-free environment for repository access. Paths accept letters, digits, hyphens, and underscores in path segments, plus dots in the filename; use forward slashes and no attachments. Keep the input packet and evidence in the clean checkout. Triage runs in a linked child session whose final reply is delivered to the parent session.

The packet should contain an issue ID and symptom, plus local references to any known duplicates or fixes. If you have reproduction evidence, include the exact revision, command or steps, expected and observed behavior, and an artifact reference if available. Put freshly captured evidence in a locally ignored packet (for example, add `/intake/` to `.git/info/exclude` in a disposable clone) so storing it doesn't change the revision you tested or dirty the checkout. Never put credentials or customer data in packets sent to the model.

The job verifies the checkout revision and classifies **operator-supplied evidence**. It does not rerun app code, query a live tracker, change files, or publish a PR. Missing or stale evidence yields `needs human` unless a matching local issue or fix establishes `duplicate`. The agent permission rules are not an OS sandbox. There is no scheduler; merging, deploying, and replying to users are out of scope.

## Factory intake

Install `bd` and initialize Beads in the repository first, with permission if not already initialized. From a clean disposable checkout, ask Factory to work on a Beads ID. For a suitable bug Factory can call `factory-intake` with `app-a1b2`; `/factory-intake app-a1b2` is also available directly. Intake reads the issue using `bd show <id> --json --readonly --sandbox`, rejects closed issues, appends `/intake/` to `.git/info/exclude` when missing, writes `intake/app-a1b2.md`, and starts triage. Reproduction fields are copied only when the issue description labels `Revision`, `Command`, `Expected`, or `Observed`. Otherwise those fields stay `unavailable`. The command does not run the recorded command.

Intake checks the Beads ready queue and atomically claims the issue with a session-specific actor before starting triage. A blocked or contested issue is not started. If intake fails after claiming, it reports that the claim was retained so it can be inspected; it does not release another actor's claim. Factory must not close an issue before verification. Existing Beads storage and sync configuration are left intact; no remote is configured automatically.

Station tool calls are restricted to Factory. Intake and triage check station and subagent permissions before side effects. The bundled Factory agent asks before a station starts. If you keep a legacy or customized Factory definition, merge the station permission rule to get the same prompt.

Factory selects the execution path by task. Small changes use one implementation agent; a bug with suitable evidence may use the stations; independent implementation slices can run in parallel with disjoint path ownership. The instructed default is at most four active child sessions overall (up to two researchers and three workers within that total), with one coordinated verification run. These are prompt-level limits, not a runtime-enforced semaphore. Use one active Beads issue by default and preserve existing changes.

## After triage

`/factory-repro` and `/factory-fix` are paused. They do not start a child, run a command, or accept a test result. A packet’s `Command` field is reporter-supplied evidence, not permission to run it. For a supervised fix, choose a trusted project test independently of the packet, verify that it fails for the reported reason before editing product code, then rerun the same test after the fix. Report a blocker if that proof is unavailable.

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

Runtime loads add missing assets without pruning the global directory. For explicit maintenance, the `installPlugins` API accepts `reconcile: true` together with the intended destination and bundle selection. Use `configure: false` to leave `opencode.json(c)` alone. Reconciliation removes only unchanged files recorded as installer-owned; legacy and locally modified files are preserved. On upgrade, compare existing `commands/compat.md`, `commands/learn.md`, `commands/poteto-mode.md`, `agents/factory.md`, and `skills/factory-triage/SKILL.md` with the bundled versions. If you customized them, merge the routing, permission, and triage command changes. Otherwise, back up and move the old files out of the config directory, then reload to install the current versions.

## After install

Restart OpenCode and select `factory`. Set `default_agent` to `factory` yourself for startup; the plugin does not change config or overwrite global `AGENTS.md`. OpenCode loads files named in `instructions`; do not add `WORKFLOW.md` there. Run `node scripts/check-host.mjs` from a clone to flag version/config drift before trusting the V2 hook.
