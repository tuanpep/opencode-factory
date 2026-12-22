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
3. Synthesize findings after the requested passes finish. Establish conformance and proof before weighing maintainability. Deduplicate findings, resolve disagreements against evidence, and separate blockers from optional follow-ups. File length alone does not block. If a requested reviewer is unavailable, state which pass was not run and use the ordinary review; do not install anything or invent a substitute runner.

Report the highest-signal findings and remaining uncertainty. No file changes or shipping.
