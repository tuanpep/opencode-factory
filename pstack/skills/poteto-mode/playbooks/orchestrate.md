### Orchestrate

Factory is the only dispatcher. This playbook helps scope a program; it is not a scheduler. Use the existing Factory board and epic workflow for tracked work. Do not start a second queue, coordinator, cloud worker, or approval flow. A leaf or headless phase stays in its assigned scope and returns its findings or phase outcome.

1. **Frame.** Name the observable result and split the program at real dependencies. For a small or coupled task, keep one owner. For tracked work, use the Factory plan and existing file claims.
2. **Brief.** Give each independent unit an outcome, disjoint write paths, prerequisites, an exact check, a finite timeout, and the evidence to return. Pass downstream units the evidence they need. Escalate unresolved security, concurrency, data-loss, or irreversible design decisions instead of guessing.
3. **Pilot.** Prove one representative unit before repeating an unfamiliar brief or check. Amend the remaining briefs if the pilot exposes a bad assumption.
4. **Execute through Factory.** Interactive Factory follows its existing routing and capacity rules: at most four active children total, including at most two researchers and three workers. All children are leaves. Keep shared writes and Git changes serial. For an approved epic, Factory's existing scheduler owns worktrees, readiness, retries, and integration; this playbook does not dispatch sibling issues.
5. **Verify and report.** Keep each check tied to the tree it verified. For high-risk work, use Factory's independent review policy. A skipped or inconclusive check is not a pass. Return the verified result, evidence, held scope, and next action. Leave commits, pushes, and PR actions to the existing authorization rules.
