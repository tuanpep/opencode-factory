---
name: factory-fix
description: Fix a reproduced Factory bug and prove it with the same unchanged test. Use from factory in the building phase after factory-repro reports failing.
disable-model-invocation: true
---

# Factory fix

The repro receipt binds one test file by its content hash and one committed command. The fix makes that same test pass without changing it.

1. Dispatch `@code` with the plan, the proving test path, and the instruction not to edit that test. Product code only, smallest change in the owning module.
2. Call `factory-fix` with the issue. The person approves the run. It reruns the receipt's command on the working tree and records the candidate commit and diff fingerprint.
   - `fixed`: the test failed on base and passes now. Run the plan's broader checks, then continue with `factory-build`.
   - `still-failing`: not fixed. Iterate, then check again.
   - `unproven`: the test passes even with the non-test changes reverted, so it does not cover the fix. Write a test that fails without the source change, then repeat `factory-repro`.
   - On `fixed`, the receipt also records a re-proof: in a temporary worktree at the base, with only test files applied the test must fail, and with the whole change it must pass.
   - The tool refuses if the test changed since the repro. If the test itself was wrong, rerun `factory-repro` first; never weaken a proving test to make it pass.
3. Rerun `factory-fix` after any later change to the diff; an old pass does not cover new code.
4. The `factory-build` skill does the self-review and reports the outcome. Committing or opening a pull request still needs the user's request.
