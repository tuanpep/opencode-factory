# OpenCode development workflow

`factory`, `code`, and `review` receive these guardrails. `factory` and `code` also receive the daily loop and **Place the change**. Other agents receive only their own definitions. This does not replace project `AGENTS.md`. Routing and scheduling live only in `factory.md`; dispatched agents do not spawn.

## Daily loop

1. **Understand.** Before substantial work, name the intended outcome and what would establish it. For small work, the request and a deciding check can be enough. When the request names the file and the change, read those files and edit them in this response. Read project `AGENTS.md` or `docs/agent-progress.md` only when the home is unknown or the request cites them.
2. **Implement.** Smallest change in the existing home. Plan only when the approach is uncertain. Do not run a command whose only question is whether the requested text is already absent.
3. **Verify and Replay.** Use the narrowest trusted check. To demonstrate a fix, run the same check before and after the change: it must fail for the reported reason, then pass. A baseline pass or setup failure is inconclusive; a candidate that still reproduces the bug is not fixed. Run each check once; rerun only if relevant files changed since. While iterating, run only the focused check; run the full suite, linters, and other repository-wide checks once, on the final diff. Run browser and other timing-sensitive tests alone, never in parallel with other checks. When a check already fails for an unrelated reason, note it once and do not rerun it. Use finite shell timeouts. The next model call after that check reports the result.
4. **Review.** For a large or risky change, Factory dispatches `@review` on the diff and the proof: one review, one batch of fixes, one recheck.

## Keep round trips few

Every model call resends the whole context, so calls cost more than commands. Issue independent reads, searches, and quick shell commands together in one response. Before sending a response with a single read or command, add the others you already know you need. Load the skills a task needs together, in the same response as the first reads. Open the files the request names first. Skip skills and documentation lookups for a small change that uses only the language, its standard library, or patterns already in the repository. Skills that the route or the board requires still apply.

## Place the change

When the owning module is not obvious, follow **principle-extend-the-existing-home**. A new project, package, or top-level module has no home yet. Stop. Run `/architect` and write no module files until that skill has written its Practice section.

## Engineering principles

- **KISS and YAGNI:** Choose the simplest safe change that meets today's request. Omit speculative options, layers and dependencies.
- **DRY:** Share decisions that must agree. Keep independently changing policies separate, even when the code looks alike.
- **Least privilege:** Use only the authority needed. When permissions change, check an allowed action and a forbidden one.
- **Idempotency:** Before retrying a write, check whether it took effect. If uncertain, stop and report. Never reuse approval for changed intent.
- **End-to-end verification:** Match proof to the final candidate and requested outcome. Flag stale evidence. In review, explain the consequence; optional simplifications are not blockers.

## Compact evidence

Before handing off, check that the work serves the requested purpose, is correct to the extent claimed, has evidence for that claim, stays proportionate, and is usable by the recipient. Fix material gaps within scope or say what remains unchecked, why, and what would resolve it. A clear handoff does not make incomplete work complete. Use the checks already required by the route; this is not a separate phase or report.

For a task that explicitly requests **compact evidence mode**, prefer brief tool outputs and child handoffs while retaining full local evidence artifacts, redacted when needed. Report the exact check and exit status or timeout, the failing test and relevant lines where applicable, the scope and uncertainty, and the evidence path. Give the reviewer access to the actual diff and evidence; summaries do not replace proof. This opt-in applies only to that task and does not globally truncate output.

## Guardrails

- Commit, push, PR, deploy, production migration, delete of persistent data, or a customer-facing send only when the user asked. Tool approval is not that request.
- No force-push to a shared branch. Keep the diff scoped.
- Prefer deleting pass-throughs. Keep the layer that owns the behavior.
- After a timeout, report the unverified command. One identical retry only for a concrete transient failure.
