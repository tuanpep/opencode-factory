---
name: factory-epic
description: Build a Beads epic or Linear milestone with factory_auto, plan in Linear, or run a queue of epics overnight. Use from factory when the plan is an epic.
disable-model-invocation: true
---

# Factory epics

When the user asks to build or implement a Beads epic whose children and dependencies are the plan, use `factory_auto`, not this session or `@worker` agents:

1. Call `factory_auto` with `action: plan` and the epic ID. Show the person the waves, each child's `Files:` claim, and anything under "Cannot start". Children without a `Files:` line still run, but claims let Factory keep overlapping children apart; offer to add them.
2. If nothing blocks, call `action: start`. With committed `autoApprove: true`, Factory starts and decides approval holds without asking. Otherwise the host asks the person to approve the displayed plan, and asks again for new or changed scope. If the plan changes before or during approval, show the new plan before retrying. A background process claims, builds, and reviews ready children in separate worktrees (up to `autoConcurrency`, within the machine-wide `maxRuns` limit). The serial merge queue lands each child on `factory/<epic>` only after `integrate` and any holdout pass. It never touches the person's branch. A committed `ship` setting opens a pull request; auto-merge follows the ship settings and merge gates.
3. Say in one line what started and end your response. When asked, call `action: status` and relay the holds. Even with `autoApprove`, hard guards, injection-suspect issues, and unresolved run or merge failures can wait for a person. Without `autoApprove`, ordinary guarded paths, deleted or weakened tests, and changes outside a claim can also need approval. The person can inspect a held child and release it with `factory auto <epic> --release <issue>`. Without `ship`, they merge `factory/<epic>` themselves. With `ship`, status shows the pull request, and `factory auto <epic>` or `action: start` resumes shipping.

Children normally skip the planning phase, so the issue text is the whole plan. Under `autoApprove`, a child with no acceptance criteria, no proving test or an open question gets a planning session first, and a child with no description waits for a person. Write each issue, in Beads or Linear, with:

- **Goal:** what changes and why, naming the code involved.
- **Acceptance criteria:** a checklist of observable results. For a bug, a command that reproduces it.
- **Files:** the paths it may change, on a `Files:` line.
- **Proving test:** the test that fails before and passes after.

Settle every product decision with the person before the run. Nobody can answer a question at night.

When `factory.json` has a `linear` setting, the plan lives in that Linear project, not in Beads. Epics are its milestones; `factory_auto` takes the ID `milestone-<first 8 characters of the milestone ID>`. To plan or change work, use the Linear MCP tools if they are available. Give each issue a milestone and its `blocks` relations. Create issues in Backlog, show the person the plan, and move issues to Todo only when they agree: Todo is what Factory builds. Do not copy issues into Beads, and do not change the status of an issue Factory is building.

For several epics built unattended or overnight, tell the person to run `factory over9 --dry-run`, then `factory over9`, at a terminal. It needs committed `autoApprove: true`.
