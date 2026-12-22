# Factory quality control priorities

**Keep qualification off by default. First test whether Factory accepts known-bad work and whether proof survives a change of candidate.** Then run an opt-in shadow pilot on Beads bugs. Don’t make proof mandatory until the pilot shows which defects it catches and what it costs the maintainer.

## What the current checks establish

The uncommitted implementation checks Beads bugs moving from building to review. Shadow mode logs the verdict; enforce mode blocks anything other than `qualified`. The check matches ledger-backed receipts, the same test and commands, the candidate fingerprint, and isolated failure without the fix followed by success with it. That establishes what happened to **one test**, not whether it tests the reported defect. The check does not run at review approval or on the approval-required `already-done` path. See [board.ts:193–204](../src/core/board.ts#L193) and [stations.ts:209–252](../src/core/stations.ts#L209).

The [board tests](../scripts/factory-board.test.mjs#L124) accept a plan consisting solely of headings and close an issue after approval with the reason “Verified and reviewed.” These are checks of structure and transitions, not evidence of substantive review. Human approval remains required; closing is separate from shipping.

The supplied [date-grader probes](../bench/scenarios/investigate-date/grade-answer.mjs#L15) show a concrete false acceptance. “getMonth is zero-based. The formatter pads it to two digits.” passed. Appending “The root cause is a timezone conversion.” still passed. “The issue is in getMonth” was unverified. The priority is to stop certifying contradictory answers, not to force a verdict on every answer.

## What to test first

| Offline control | Expected result |
|---|---|
| Pair correct explanations and valid paraphrases with versions that add a false competing cause. Include an incomplete answer. | Accept correct variants; never auto-accept the contradiction. Route uncertainty to a person. |
| Pair a real fix with a patch that turns an unrelated test green while leaving the reported behavior broken. | Record proof and outcome separately. A maintainer-authored check of the reported behavior must expose the bad patch even if proof qualifies. |
| Qualify candidate A, enter review, then change a relevant file before approval. Repeat without changing A. | Flag B as unverified; never carry A’s proof forward. Preserve A’s evidence in the unchanged control. |

For fixes that rely on proof, compare the reviewed candidate’s revision and working-file fingerprint with the proof again at final acceptance. If they differ, identify what changed and request fresh proof and review. For `already-done`, ask what demonstrates the requested behavior on the current revision rather than requiring a fictitious patch. Keep the human decision separate.

## Rollout decision

Run the controls offline, keeping some variants out of grader development. Then, with opt-in issues, record what enforcement **would** block without changing routing. Have the maintainer judge the requested outcome before seeing the verdict, sampling passes as well as failures and unknowns. Record whether the handoff was usable separately from whether the work was correct.

- **Grader errors:** report known-bad accepts / known-bad cases and known-good rejects / known-good cases. Show unknowns / all cases separately, including how many good cases enforcement would block as unknown. Keep unlabeled outcomes out of the good/bad denominators.
- **Issue outcomes:** count distinct accepted issues with a confirmed defect attributable to the change / accepted issues observed for the same follow-up period. Report pre-acceptance catches separately. Count each issue once, even after retries.
- **Cost:** report proof attempts per issue and total active human minutes per issue across verification, adjudication, retries and rework. Compare with similar issues under the existing flow.

**Promote only the narrow stale-proof check first** if changed candidates consistently lose credit, unchanged controls retain it, and shadow review finds preventable errors without unacceptable good-work blocks or extra human time. Set those tolerances before the pilot. If evidence is sparse or most blocks are inconclusive, stay in shadow and fix the checks. Shadow observations alone cannot establish a reduction in shipped defects.

## Evidence limits

[A SWE-bench study](https://arxiv.org/abs/2503.15223) reported 7.8% counted correct despite failing developer tests. [METR’s replay](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/) accepted only about 68% of golden patches. Together these motivate testing both false acceptance and false rejection, not importing either rate as a Factory target. [Anthropic’s evaluation guidance](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) supports judging outcomes rather than prescribed paths and calibrating graders against people. Local evidence here is source inspection and three supplied probes, not a suite run or a production defect estimate.
