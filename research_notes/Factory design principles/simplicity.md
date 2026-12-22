# Simplicity in opencode-factory

**Share a decision when its callers must agree. Keep similar steps separate when callers have different responsibilities.** Ask what would happen if only one caller changed. A contradiction suggests duplicated knowledge. A legitimate difference suggests separate policies.

These recommendations apply the [project decision rules](../../docs/PROJECT-PROFILE.md#decision-rules) and [hard constraints](../../docs/PROJECT-SURVEY.md#hard-constraints). They are not new review gates. Paths and lines refer to the working tree at HEAD `e44a6af`.

## Four decisions in code

**KISS — keep the safe path easy to follow.** The [Agile Manifesto principles](https://agilemanifesto.org/principles.html) pair simplicity with technical excellence. [Hunt and Thomas, tip 72](https://pragprog.com/tips/) connect simplicity to attack surface. In `src/core/runner.ts:423–430`, Windows executable lookup handles both a native installation and an npm shim directory. A shorter shell invocation would put prompt text through a command interpreter. Keep the explicit lookup. Judge simplification by whether it preserves the no-shell behavior in `scripts/factory-session-runner.test.mjs:97`, not by lines deleted.

**DRY — give one rule one owner.** [Hunt and Thomas, tip 15](https://pragprog.com/tips/) define duplication in terms of knowledge. `resolvePhaseLimit` in `src/core/config.ts:92–94` applies a phase override before the global fallback. The daemon and epic scheduler both use it for attempt limits (`src/core/daemon.ts:117,131`, `src/core/auto/schedule.ts:483`). Reuse that function for a new retry decision. Do not merge the scheduling loops. Test both an overridden phase and one that inherits the default; see `scripts/factory-daemon.test.mjs:69,171`.

**YAGNI — defer capabilities, not the ability to change.** [Martin Fowler](https://martinfowler.com/bliki/Yagni.html) distinguishes speculative features and their ongoing maintenance cost from tests and refactoring that make later changes cheaper. The [project vision](../../docs/PROJECT-PROFILE.md#vision) retains the command runner for compatibility, not feature parity. For a session-only feature, name the current consumer before adding a runner registry, config switch or command-runner equivalent. Preserve existing command behavior. Keep host details in `src/opencode/` and extend `src/opencode/host.ts` only for operations the adapter needs now.

**Wrong abstraction — look for different reasons to change.** [Sandi Metz](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction) describes how caller-specific switches accumulate in shared code. Compare `bwrapArgs` and `checkBwrapArgs` in `src/core/sandbox.ts:143–154,192–212`. Both hide sensitive paths. Checks also isolate the network, discard checkout writes and expose the holdout read-only only for a holdout run. Keep these differences visible. Share a common default such as `HIDDEN_DIRECTORIES`, not a single builder whose flags can accidentally give a check phase-agent privileges. If a helper already mixes policies, pin each caller's behavior in tests, inline its relevant branches, then extract only the rules that still match. Check both `scripts/factory-sandbox.test.mjs` and `scripts/factory-sandbox-checks.test.mjs` on Linux.

## Agent review

Use the existing review pass. `opencode-workflow/opencode/agent/review.md:97–105` asks for required behavior, independent proof and severity. `opencode-workflow/opencode/agent/factory-run-review.md:128–132` keeps headless review read-only and requires an outcome. Apply the same reasoning without adding a station or asking the reviewer to implement a refactor.

1. Name the behavior and the test that distinguishes success from failure. Which current requirement needs the extra option or layer?
2. Compare two callers. State what must stay identical and what may differ. Trace a concrete input through both before recommending extraction.
3. Cite the affected line, consequence and missing or failing proof. Block a demonstrated regression, unsafe behavior or missing required proof. Label a proof gap as such. Treat optional simplification as a follow-up, not a defect.

**Example, hypothetical diff:** A scheduler reads only global `maxAttempts = 5` when building allows one attempt. After one failure the daemon stops but the scheduler can retry. Report that mismatch and request a scheduler test with the same override. By contrast, two similar sandbox argument lists alone justify no finding. Show that a check actually loses isolation or identify the specific proof missing.

**Limits.** This is static analysis, not a benchmark or a report of observed regressions. The sources offer design judgments, not numerical thresholds for extraction. The Agile text supports the simplicity interpretation, not the origin of the KISS acronym. No tests or agent replays ran. The Windows launch test and Linux sandbox checks require different hosts; see the [survey's platform gaps](../../docs/PROJECT-SURVEY.md#known-gaps-and-open-risks).
