# Pstack and Thermos: what to keep, fix, and test

**Decision · 22 December 2026:** Keep Factory’s orchestration and review rules. Two bundled instructions are outdated for this host; neither establishes that the underlying practices are obsolete. Borrow individual Superpowers practices rather than replacing Pstack. Test Codex first as a second reviewer, not as the authority to merge.

## Pstack: retire the conflicting scheduler

The optional [Poteto playbook](../pstack/skills/poteto-mode/playbooks/orchestrate.md#L15-L21) describes nested Task dispatch with roughly ten children in flight. [Factory](../opencode-workflow/opencode/agent/factory.md#L146) caps concurrent children at four and prohibits children from spawning. Disable that playbook on OpenCode until it delegates scheduling to Factory. Keep its disjoint ownership and independent verification practices.

Preserve [verify-this](../opencode-workflow/opencode/command/verify.md#L6) for baseline comparisons, [how](../pstack/skills/how/SKILL.md) and [why](../pstack/skills/why/SKILL.md) for investigation, and [architect](../opencode-workflow/WORKFLOW.md#L18) for new module boundaries. Removing the bundle would break existing instructions.

| Alternative | Best use here |
|---|---|
| [Superpowers](https://github.com/obra/superpowers/blob/main/docs/README.opencode.md) | Pilot test-first implementation and verification before claiming completion. Its [23 January 2026 OpenCode fixes](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md) warrant a compatibility check, not a second dispatcher. |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec/blob/main/docs/commands.md) | Use proposals and archived specification changes when behavior must remain traceable across releases. Skip the extra documents for routine fixes. |
| [GSD](https://github.com/open-gsd/gsd-core) | Consider only if replacing the board. Running two planning and progress systems risks conflicting task state. |

## Thermos: fix invocation, preserve judgment

Replace the [stale dispatch instructions](../thermos/skills/thermos/SKILL.md#L15-L17) (`subagent_type`, `run_in_background`) with a reference to [Factory’s interactive policy](../opencode-workflow/opencode/agent/factory.md#L107-L115). Factory adds Thermos for deep or specified high-risk reviews; quality review is opt-in. Don’t blindly resync from [Cursor upstream](https://github.com/cursor/plugins/tree/main/thermos): [v0.6.0](../CHANGELOG.md#L372-L385) deliberately made file length a cue to inspect, not grounds to block.

The [headless runner](../src/core/runner.ts#L35-L52) selects `factory-review`, not Thermos. Changing Thermos alone won’t improve that path. Keep [bot threads](../src/core/ship.ts#L531) advisory, separate from the review verdict.

- **First challenger:** [Codex](https://github.com/openai/codex/blob/main/codex-rs/exec/src/lib.rs) for pre-PR review against the same base, before publishing a branch.
- **Other needs:** [CodeRabbit CLI](https://docs.coderabbit.ai/cli/reference) for a Windows pilot ([9 December, v0.9.9](https://docs.coderabbit.ai/changelog)); [Greptile](https://www.greptile.com/docs/code-review/evaluate-with-cli) for replaying committed historical changes. [Semgrep diff scans](https://semgrep.dev/docs/semgrep-ci/sample-ci-configs) complement either with repeatable rule checks, not behavioral judgment.

## Adoption test

1. Freeze 30 eligible historical diffs: 15 with independently confirmed regressions and 15 clean controls, matched by size and risk. Exclude later fixes and PR discussion. Use credential-free snapshots and approve any external code transfer first.
2. Keep the same primary review. Compare **A: plus Thermos** against **B: plus Codex**. Give both identical base/head, task, proof results, read-only permissions, and time budget. Pin versions, record models, and randomize order. Score headless review separately against its actual baseline.
3. Blind the adjudicator to source. Count unique confirmed blockers missed by primary review, clean diffs wrongly blocked, median elapsed time, reviewer minutes, and total cost including subscriptions and usage. Require reproducible evidence of broken behavior, regression, security exposure, or data loss.
4. Switch only for more confirmed catches without more false blockers and within a preset time and cost ceiling. Retain the incumbent on ties; repeat close results on fresh diffs.

**Evidence limits:** No latest-upstream sync audit, live runs, or comparative performance measurements. Recommendations rank fit, not measured accuracy.
