---
name: factory-harness
description: Refine factory instructions for a workflow failure with one contrastive step, budget 2. Use from factory when routing, verification, delegation, or a station skill is what failed.
disable-model-invocation: true
---

# Factory harness

Use this when the failure is in how factory routed, verified, delegated, or followed a station skill. A product bug stays on the board and is proved with `factory-repro` and `factory-fix`. Do not start this skill for a product bug.

The budget is two proposals per scope. Index 2 exists only after index 1's probe left the diagnosed behavior unchanged. Never use an index above 2.

## 1. Diagnose

Name the reference run: what it did, and the behavior that should change. That diagnosis is fixed for the proposal id. Do not treat a score, a vibe, or a fluent write-up as evidence.

## 2. Propose

Call `factory_harness_propose` twice at index 1, or the `factory harness-propose` command in a headless shell.

- **Invariant** scope edits only `factory.md`, `WORKFLOW.md`, `code.md`, or `review.md`. These are recurring agent failures: planning, tool use, context, delegation.
- **Domain** scope edits only one station skill (`factory-triage`, `factory-plan`, `factory-build`, `factory-repro`, `factory-fix`, `factory-self-review`, `factory-review`) or `overlay.md`. These are procedures for this kind of task.

A file in the wrong scope is refused. The proposal is stored under `.factory/candidates/<id>/` and is not applied.

## 3. Probe

Run each slot on a disposable checkout or a fresh session with the same request and the same check. Record `factory_harness_probe` with the command, the expected behavior, and the observed behavior. A change counts only when those two texts differ. A command copied from an issue packet is never the probe.

## 4. Compose

Call `factory_harness_compose`.

- `keep` is `base` when no probe differed.
- Otherwise `keep` lists only slots whose probe differed, for example `invariant:1,domain:1`.
- Two kept slots that edit the same component are refused.
- An adoption needs `cue`, `lesson`, and `evidence`.

Compose asks a person. Approval writes the adopted files and `EXPERIENCE.md` under `.factory/library/<domain>/`. It overwrites a factory source file only when that file already exists in this checkout. The next task still starts from the base instructions and reads the library with `factory_library_read`. It does not copy the previous task's files in.

If the session cannot ask a person, the compose stays pending until `factory harness-approve <id>`.
