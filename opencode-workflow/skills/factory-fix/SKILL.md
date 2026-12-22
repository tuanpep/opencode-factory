---
name: factory-fix
description: Fix a reproduced Factory bug and prove it with the same unchanged test. Use from factory in the building phase after factory-repro reports failing.
disable-model-invocation: true
---

# Factory fix

The repro receipt binds one test file by its content hash and one committed command. For fix proof, the receipt must also record `expect`: a short output string that identifies the reported failure.

1. Implement the smallest change in the owning module without editing the proving test. Only interactive Factory may delegate that slice to `@code`; a headless builder implements it inline within its permissions.
2. Call `factory-fix` with the issue. Follow the station's existing permission flow; do not ask for interactive approval in a headless phase. Factory checks the working tree and records the candidate commit and diff fingerprint, including non-ignored untracked files.
   - `fixed`: the same check failed with `expect` on the isolated base plus test changes, and passed on both the working tree and the isolated candidate. Run the plan's broader checks, then continue with `factory-build`.
   - `still-failing`: the local test failed. Iterate, then check again.
   - `unproven`: the isolated baseline passed or failed for a different reason, or the isolated candidate failed despite the local pass. Investigate the contradiction before claiming a fix.
   - `inconclusive`: proof could not be completed. Resolve the blocker and rerun; if the repro has no `expect`, rerun `factory-repro` with one.
   - The tool refuses if the test or committed test or setup command changed since the repro. Never weaken a proving test to make it pass.
3. Rerun `factory-fix` after any later change to the diff; an old pass does not cover new code.
4. The `factory-build` skill does the self-review and reports the outcome. Committing or opening a pull request still needs the user's request.
