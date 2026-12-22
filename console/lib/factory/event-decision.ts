import type { FactoryEvent } from "opencode-factory/api";

type DecisionLabel =
  | "approvalPending"
  | "approvalRejected"
  | "approvalNotGranted"
  | "approvalApplyFailed"
  | "proofBlocked"
  | "proofAdvisory"
  | "proofPassed"
  | "proofChecked";

export interface EventDecision {
  kind: "approval" | "qualification";
  label: DecisionLabel;
  phase: string | undefined;
  outcome: string | undefined;
  evidence: string[];
  verdict: "qualified" | "needsRework" | "unverified" | undefined;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : undefined;

/** Classify existing rows as well as rows with recorded explanations. This never infers a move. */
export function eventDecision(event: FactoryEvent): EventDecision | undefined {
  const explanation = event.explanation;
  if (
    event.station === "qualification" ||
    explanation?.rule === "qualification"
  ) {
    const decision =
      explanation?.rule === "qualification" ? explanation : undefined;
    const verdict =
      event.verdict === "qualified" ||
      event.verdict === "needsRework" ||
      event.verdict === "unverified"
        ? event.verdict
        : undefined;
    const evidence = decision?.evidence;
    return {
      kind: "qualification",
      label:
        event.mode === "shadow" || decision?.decision === "advisory"
          ? "proofAdvisory"
          : event.blocked === true || decision?.decision === "blocked"
            ? "proofBlocked"
            : verdict === "qualified" || decision?.decision === "passed"
              ? "proofPassed"
              : "proofChecked",
      phase: "building",
      outcome: "review",
      evidence:
        evidence?.kind === "bug-proof-receipts"
          ? [text(evidence.repro), text(evidence.fix)].filter(
              (ref) => ref !== undefined,
            )
          : [],
      verdict,
    };
  }
  const decision =
    explanation?.rule === "approval-required" ? explanation : undefined;
  const status =
    decision?.decision ?? (event.approval ? event.status : undefined);
  let label: DecisionLabel;
  switch (status) {
    case "pending":
      label = "approvalPending";
      break;
    case "rejected":
      label = "approvalRejected";
      break;
    case "not-granted":
      label = "approvalNotGranted";
      break;
    case "apply-failed":
    case "failed":
      label = "approvalApplyFailed";
      break;
    default:
      return undefined;
  }
  const evidence = decision?.evidence;
  const reference = text(
    evidence?.kind === "approval"
      ? evidence.id
      : evidence?.kind === "approval-prompt"
        ? evidence.resource
        : event.approval,
  );
  return {
    kind: "approval",
    label,
    phase: text(decision?.phase ?? event.phase),
    outcome: text(decision?.outcome ?? event.outcome),
    evidence: reference ? [reference] : [],
    verdict: undefined,
  };
}

/** Decision records may carry the proposed destination in older histories. */
export function moveDestination(event: FactoryEvent): string | undefined {
  return event.status === "pending" ||
    event.status === "rejected" ||
    event.status === "failed"
    ? undefined
    : text(event.to);
}

/** Match the recorded reviewer move, including histories from before explanations were added. */
export function isReviewerRework(event: FactoryEvent): boolean {
  return (
    event.source === "factory_record_review_verdict" &&
    event.phase === "review" &&
    event.outcome === "request-changes" &&
    event.to === "building" &&
    event.status === undefined &&
    !(event.agent === "factory-auto" && event.session === "auto")
  );
}

/** Recorded blocker text belongs to the move; Auto send-backs have findings too, but not reviewer rework. */
export function moveFindings(event: FactoryEvent): string[] {
  return Array.isArray(event.blocking)
    ? event.blocking.map(text).filter((finding) => finding !== undefined)
    : [];
}
