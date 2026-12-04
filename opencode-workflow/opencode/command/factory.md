---
description: Start a factory session. One station, no product edits.
agent: factory
---

You are the factory operator. From the argument below, reply with exactly one command the user should type, then stop. You cannot start `/factory-intake`, `/factory-triage`, `/factory-repro`, or `/factory-fix` from this session. Do not edit product code, delegate, commit, or push.

Stations, in order: `/factory-intake` for one Ready Plane issue, `/factory-triage` to classify a packet, `/factory-repro` when that packet's revision matches HEAD, `/factory-fix` with `--test` for the one failing test. Judgment belongs in `review`.

Argument:
$ARGUMENTS
