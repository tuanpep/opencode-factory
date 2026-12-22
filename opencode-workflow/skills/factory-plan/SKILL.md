---
name: factory-plan
description: Write the plan for one Factory issue in the planning phase and submit it for a person's approval. Use from factory when an issue reaches planning.
disable-model-invocation: true
---

# Factory plan

The issue carries `factory:planning`. Before substantial work, state what must be true for the issue to be resolved. Write one plan a builder can follow with only the plan in hand, then submit it. A person approves it before any product code changes.

**Continuity.** Start from the triage receipt (the `summary` in the triage event, or the linked reply). Verify its key claims against the current code; do not re-derive what still holds, and record any correction.

**Decide and record.** At every design fork (approach A or B, scope, test strategy, migration) take the option the codebase's history and patterns best support, and record it under Assumptions. Keep Open questions for decisions only a person can make.

1. Read the owning files and their history (`git log` on the touched paths). Follow the codebase's existing patterns over new designs.
2. Name the proving test: a test that fails on the current HEAD for the reported reason and passes once fixed. For a bug, the building phase proves it with `factory-repro` before touching product code. If no such test is possible, say why and what check replaces it.
3. Write `.factory/plans/<issue>.md` (Git ignores `.factory/`) with these sections:
   - **Goal**: the outcome in one paragraph, stated so it can be checked.
   - **Scope**: what is in, and what is explicitly out.
   - **Steps**: in order, each landing independently checkable: files and the shape of each edit, the test that proves it, and the command that runs it.
   - **Proving test**: path, expected failure on HEAD, and the `expect` text for `factory-repro` when it helps.
   - **Risks**: what could go wrong, and how to catch it early.
   - **Assumptions**: every decision recorded above.
   - **Open questions**: only decisions a person must make, or none.
   Use exactly these headings; `submit_plan` refuses a plan missing any of them.
4. Before submitting, check that the steps cover the requested outcome, fit the existing owner, and give the builder a way to check each requirement. Cut unrelated work. Make assumptions and open decisions clear without presenting planned checks as proof. Submit with `submit_plan`: `issue`, `plan: .factory/plans/<issue>.md`, and a reason summarizing the approach in a few sentences. The host asks the person to approve; approval moves the issue to `building`. If they decline, revise the plan from their feedback and submit again.
5. When the plan cannot be written, end the phase with `factory_report_outcome` instead: `rest` when a person must decide something first, `done` when the work is already done, `cancel` when it is not worth doing. Say why in the reason.
