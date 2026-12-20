# Platform research and hardening proposal

How other software factories work, what opencode-factory can learn from them, and a ranked plan to harden it. Written 2026-12-20 at v0.15.0. Vendor claims below are the vendors' own and unverified.

## The field in one table

| Platform | Shape | Where agents run | Verification model | Human gates | What to take from it |
|---|---|---|---|---|---|
| **Mastra Factory** (OSS, beta Sep 2026) | Kanban board: Intake, Triage, In Progress, Review; separate PR review board | Hosted or self-hosted, GitHub and Linear intake | Review agents plus PR checks | Plan approval and merge | Already the upstream of our board and review rules. Watch its PR-review board and Linear intake |
| **OpenAI Symphony** (spec, Apr 2026) | A `SPEC.md` that turns a Linear board into a control plane; every open task gets an agent | Codex cloud sandboxes | Humans review results | Review | The spec-as-supervisor idea: work is decoupled from sessions and from PRs. One issue can be investigation only, or many PRs |
| **SuperPlane 1.0** (OSS, Apache-2.0) | Ticket to verified PR, model-agnostic, self-hosted | Self-hosted | Readiness check before start; works through failed checks **and review feedback** | People decide what ships | A readiness gate before an agent starts, and review comments as first-class input |
| **SWE-AF / AgentField** (OSS) | Goal to merged code; PM, architect, coder, reviewer, tester roles | Own control plane | Three nested control loops; a failed issue triggers an advisor; escalation replans the remaining DAG; **every action cryptographically attested** | Draft PR | Replan the epic DAG on failure instead of only retrying a child; signed action log |
| **StrongDM factory** (internal, Feb 2026) | Non-interactive: humans write intent and scenarios, agents do the rest | Internal | **Holdout scenarios** kept outside the repo so agents cannot game them; a "Digital Twin Universe" of fake third-party services; a satisfaction score instead of pass/fail | Intent and scenarios only | Holdout tests. Agents returned `true` to pass narrow tests, so the judge must see tests the builder did not |
| **Augment** (internal) | Find the current bottleneck, automate it, repeat | Internal | The bottleneck moved from writing code to review, verification, planning, and incidents | Varies | Measure where work waits; that is the next thing to automate |
| **Factory.ai Droids**, **Devin**, **Codex cloud**, **Copilot coding agent**, **Jules**, **Cursor background agents** | Assign an issue, get a PR | Per-task cloud VM or container. Codex: network off by default. Cursor: optional self-hosted runners | CI plus optional AI review | PR review | Isolation is the default everywhere. A per-task sandbox with no network and no ambient secrets is table stakes |
| **OpenHands** (OSS) | Self-hosted agent controller | Docker per session; teams add gVisor or Kata | Tests and CI | PR review | The cheapest path to real isolation for a local factory is a container per run |

## Where opencode-factory stands

Strong already, and ahead of most of the list:

- **Evidence over claims.** Repro and fix receipts, the Harness² edit rows, and `no-outcome` for runs that do not report. Few platforms record why a run passed.
- **Least privilege per phase.** Deny-all phase agents enforced by OpenCode, not by prompt text.
- **Trust only HEAD.** Config comes from the committed `factory.json`; issue text is quoted, never executed.
- **Safe shipping.** GitHub auto-merge only when the base requires checks; Factory never merges or moves the base itself.
- **Local-first and owned.** No hosted service, two runtime dependencies, the console reads only `/api/v1`.

Behind the field:

1. **No OS isolation for building.** The building agent's shell runs any command on the host. Every cloud platform gives each task its own sandbox.
2. **Ambient secrets reach every phase.** `src/core/runner.ts:487` builds the run environment as `{ ...env, ...passed, ... }`. The whole parent environment, including `GH_TOKEN`, provider keys, and cloud credentials, goes to every phase. The `runner.env` allowlist adds names but removes nothing, so it does not act as an allowlist.
3. **The judge sees only what the builder wrote.** Review and `integrate` run tests the building agent could change. Deleted tests are held, but weakened assertions are not.
4. **Review comments and readiness.** SuperPlane and Mastra feed review feedback back to building; ours needs a person (backlog #5). The Beads ready check and the claim are separate (backlog #4).
5. **Failure handling stops at retry.** A failing child retries up to `maxAttempts`, then waits for a person. SWE-AF replans the rest of the DAG.
6. **The audit log is plain JSONL.** An agent with a shell in the checkout can write `.git/factory/` (it shares the common git dir through worktrees).

## Proposal

Ranked by risk removed per unit of work. Sizes as in the profile backlog: S, M, L.

### Tier 1: harden now

| # | Change | Why | Size |
|---|---|---|---|
| H1 | **Scrub the run environment.** Start phases from a minimal base (`PATH`, `HOME`, `LANG`, `TERM`, `TMPDIR`, OpenCode's own provider vars) plus the `runner.env` allowlist. Never pass `GH_TOKEN`/`GITHUB_TOKEN` to building; only the ship step, which runs in Factory's own process, uses `gh`. Add a test that a sentinel var does not reach the runner | Closes credential exfiltration by a prompt-injected build. Cheapest high-value fix | S |
| H2 | **Protect Factory state from agents.** Deny writes to `.git/factory/**`, `.factory/**`, and `factory.json` in every phase profile, and check after each run that `approvals.json` and receipts were not changed by the run (hash before, compare after) | An agent that can edit `approvals.json` can approve itself, which breaks decision rule 2 | S |
| H3 | **Quarantine issue text.** Wrap intake text in a delimited untrusted block in every phase prompt (it may be already in some), strip invisible Unicode and HTML comments, and flag issues containing tool names, `factory approve`, or URLs to raw scripts | Issue text is the main prompt-injection path. Quoting it is good; detecting it gives a person a reason to look | S |
| H4 | **Hash-chain the event log.** Each `events.jsonl` and `runs.jsonl` line carries `prev` (SHA-256 of the previous line). `factory doctor` verifies the chain | A cheap form of SWE-AF's attestation. Tampering becomes visible | S |

### Tier 2: isolation

| # | Change | Why | Size |
|---|---|---|---|
| H5 | **Optional sandbox for building.** A `sandbox` setting in `factory.json`: `none` (today), `bwrap` on Linux (bubblewrap: read-only root, writable worktree only, network off unless allowed), or `container` (Docker or Podman, worktree mounted). Start with Linux and bubblewrap since it needs no daemon. Keep OpenCode's permission profiles as the inner layer | Turns "phase permissions are not an OS sandbox" from a known gap into a choice. Matches Codex and OpenHands defaults | L |
| H6 | **Network egress policy.** With a sandbox, building gets no network by default; `sandbox.allowHosts` opens the package registry. `setup` (install) runs before the agent with network, the agent runs without | Most exfiltration needs the network. Splitting install from build is how Codex does it | M |
| H7 | **Resource limits per run.** CPU, memory, and wall-clock caps through the sandbox or `prlimit`; count `integrate` in run slots | Run slots count agents, not load (a known gap) | M |

### Tier 3: verification

| # | Change | Why | Size |
|---|---|---|---|
| V1 | **Holdout checks.** A `holdout` command in `factory.json` that runs tests from a path the building agent cannot read or write (outside the worktree, or denied in its profile). `integrate` runs them on the merged result; review sees only pass or fail | StrongDM's main lesson: the builder must not see the judge's tests | M |
| V2 | **Test-weakening guard.** Beyond deleted tests, flag diffs that remove assertions, add `skip`/`only`/`todo`, lower coverage thresholds, or widen snapshot files. Treat them like guarded paths | Agents pass narrow tests by weakening them | M |
| V3 | **Mutation spot check on fixes.** For a bug fix with a repro receipt, revert the source change and confirm the new test fails (the receipt says it failed before; prove it again on the final diff) | Proves the test covers the fix, not only that it passes | S |
| V4 | **Scheduled bench in CI** (backlog #6) with a token budget, and the skill routing replays (backlog #2) | The only check of model judgment | M |

### Tier 4: flow, as the field does it

| # | Change | Why | Size |
|---|---|---|---|
| F1 | **Readiness gate and atomic claim** (backlog #4). Before a build starts, check dependencies, a test command, and a clean base, then claim in one Beads step or recheck after | SuperPlane checks readiness first; it prevents wasted runs | M |
| F2 | **Review comments back to building** (backlog #5, roadmap phase 2). A PR review comment becomes a fix child, like failing checks do now, under the same `ship.fixAttempts` bound | Both Mastra and SuperPlane do this; it is the last manual step in full auto | L |
| F3 | **Replan on repeated failure.** When a child hits `maxAttempts`, run a planning session over the remaining epic DAG with the failure evidence, and ask a person to approve the new plan | SWE-AF's escalation loop. Today the epic stalls | M |
| F4 | **Bottleneck view.** Insights already has lead time and flow per phase. Add "time waiting for a person" per gate | Augment's method: automate where work waits | S |
| F5 | **Console approvals** (backlog #7) behind the existing API token, with CSRF protection and an audit row naming the approver | The console is the board but cannot decide | L |

## What not to copy

- **Hosted, multi-user, cloud VMs.** Out of scope by the profile, and the local-first design is a strength.
- **Runner-agnostic orchestration** (Symphony's any-agent stance). The profile chose OpenCode as the core. Take Symphony's idea that work is not one session or one PR, not its runtime neutrality.
- **Satisfaction scores in place of tests.** StrongDM's LLM-judged scenarios suit a team with twins of every service. For a local factory, holdout tests (V1) give most of the benefit with deterministic results.

## Suggested order

1. H1, H2, H4 in one patch release: small, testable, no new dependencies.
2. H3 and V3 next: prompt and receipt changes only.
3. V1 and V2 in a minor release: new `factory.json` settings.
4. H5 and H6 as a roadmap phase, "Sandbox", Linux first.
5. F1 to F5 follow the existing roadmap.

## Beads issues

Filed 2026-12-20. `of-m4d` (land the uncommitted working tree) blocks every epic. Run `bd ready` for what can start.

| Epic | Children | Proposal items |
|---|---|---|
| `of-cht` Hardening: secrets, Factory state, and untrusted input | `.1` scrub run env, `.2` detect state tampering, `.3` hash-chain logs and `factory audit`, `.4` hard guards under autoApprove, `.5` sanitize issue text | H1, H2, H4, H3, and a new hard-guard item: under autoApprove, `.github/workflows/**` changes merge without a person |
| `of-82v` Verification | `.1` test-weakening guard, `.2` re-prove fix on final diff, `.3` holdout checks, `.4` scheduled bench, `.5` routing replays | V2, V3, V1, V4 |
| `of-gci` Sandbox | `.1` design, `.2` bwrap mode, `.3` egress allowlist, `.4` resource limits | H5, H6, H7 |
| `of-jvw` Flow | `.1` atomic ready and claim, `.2` review comments to fix children, `.3` single issues ship, `.4` replan on exhaustion, `.5` gate waits and limits in the API, `.6` design console approvals | F1 to F5, backlog #4, #5, #7, #10 |
| `of-byn` Rework | `.1` split `auto.ts`, `.2` harness CLI tests, `.3` retire harmful library entries, `.4` Playwright in CI | backlog #1, #3, #9 |

Ordering inside the graph: `of-cht.1` → `.2` → `.3` (shared `runner.ts`, `state.ts`). `of-byn.1` (the `auto.ts` split) goes before every child that edits `auto.ts`: `of-cht.4` → `of-82v.1`, `of-82v.3`, `of-gci.4`, `of-jvw.2`, `of-jvw.4`. Console approvals (`of-jvw.6`) wait on state-tamper detection, because the API token is readable by a same-user agent.

## Sources

- [Composio: Best AI software factories in 2026](https://composio.dev/blog/best-ai-software-factories)
- [Mastra Factory](https://mastra.ai/factory), [beta announcement](https://mastra.ai/blog/announcing-mastra-factory-beta), [Mastra: 9 best software factory platforms](https://mastra.ai/articles/best-software-factory)
- [OpenAI: Symphony](https://openai.com/index/open-source-codex-orchestration-symphony)
- [SD Times: SuperPlane 1.0](https://sdtimes.com/agentic-development/superplane-1-0-an-open-source-software-factory/)
- [SWE-AF architecture](https://github.com/Agent-Field/swe-af)
- [Simon Willison on the StrongDM software factory](https://simonwillison.net/2026/Feb/7/software-factory/), [StrongDM blog](https://www.strongdm.com/blog/the-strongdm-software-factory-building-software-with-ai), [The New Stack](https://thenewstack.io/agentic-software-factory-sensor/), [Stanford Law](https://law.stanford.edu/?p=557739)
- [Augment: how we built our software factory](https://augmentcode.com/blog/beyond-ai-coding-agents-how-we-built-augments-software-factory), [O'Reilly Radar](https://www.oreilly.com/radar/?p=19732)
- [Background coding agents compared](https://techsy.io/en/blog/background-coding-agents-compared), [Devin vs OpenHands sandboxing](https://fast.io/resources/devin-ai-vs-openhands/), [Rework: background coding agents](https://resources.rework.com/tools/ai-coding/best-background-coding-agents-2026)
