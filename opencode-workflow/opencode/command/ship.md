---
description: Review-and-ship the current branch. Commit, push, or open a PR only if the user asked.
agent: factory
---

Load the `review-and-ship` skill and follow it for the current branch.

Read `git status -sb`, `git log --oneline -12`, and `git diff HEAD` with the tools. Do not paste a raw diff into the reply. Keep unrelated changes untouched. Run the targeted check. Commit, push, or open a pull request only when the user explicitly asked below.

Task:
$ARGUMENTS
