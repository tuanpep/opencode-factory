---
description: Inspect failing CI or local checks and apply a focused fix.
agent: factory
---

Load the `fix-ci` skill. Factory may use `@ci-watcher` for a bounded PR check. Use `loop-on-ci` only on an explicit monitoring request. Fix the root cause and re-run the failing check. Do not commit, push, or open a PR unless explicitly asked.

Task:
$ARGUMENTS
