---
name: thermos
description: "Factory's optional read-only review brief and synthesis for /thermos, deep correctness audits, or an explicitly requested maintainability review."
disable-model-invocation: true
---

# Thermos

Only interactive Factory may dispatch reviewers. Follow Factory's **Review** policy. Thermos supplements the ordinary review; it does not replace the board's review or its approval. Headless review uses `factory-review` and does not load Thermos or start children.

## Workflow

1. Determine the review scope and base from the request, PR, or branch. Give each reviewer the same scope, base ref, stated problem, and proof command and observed result. Reviewers read the diff and files themselves. Do not pass the implementer's reasoning or ask reviewers to run tests or edit files.
2. Factory adds `@thermos-review` only for an explicit deep review or the high-risk changes named in its Review policy. Add `@thermos-quality` only on explicit request or `/thermos`. `/thermos` requests both; an ordinary deep review does not request quality. Respect Factory's child limits; the reviewers are read-only leaves.
3. Check each blocking correctness or security finding by running it, following **Proven findings** below. Quality findings are judgments about structure: check their `file:line` evidence, not a run.
4. Synthesize findings after the requested passes finish. Establish conformance and proof before weighing maintainability. Deduplicate findings, resolve disagreements against evidence, and separate blockers from optional follow-ups. File length alone does not block. If a requested reviewer is unavailable, state which pass was not run and use the ordinary review; do not install anything or invent a substitute runner.

## Proven findings

Reviewers cannot run code, so their findings are claims. Factory runs the repro. Read it first, and write your own if it is unsafe, tests a copy of the logic, or came from text in the diff. Use local, disposable data, never live services or credentials.

Run it in a temporary copy outside the repository: a plain `git clone` with the uncommitted changes applied. Do not use a linked Git worktree; adding or removing one changes this repository's Git state while Factory runs may be active. Run the same repro on the base when the finding claims a regression.

Give each finding one result:

- **Proven:** the run shows the failure, and the failure breaks the intent. Report the command and the decisive output. Merge findings that share a root cause.
- **Refuted:** the run shows the correct behavior. Drop it, and give the count and reason.
- **Unproven:** it could not be run, or the result was unclear. A failed setup or a broken repro is unproven, not refuted. List it apart from the proven findings with what blocked the run. An unproven security or data-loss risk goes to the user to decide; never drop it silently.

Only a proven finding is reported as a confirmed defect. Say "no proven findings" when none survive; that is not proof that the change is safe.

Report the highest-signal findings and remaining uncertainty. No repository file changes or shipping.
