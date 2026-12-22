import type {
  BoardResponse,
  EpicSummary,
  RunHealth,
} from "opencode-factory/api";

import type { AttentionItem } from "@/lib/factory/attention";

/** What the attention row says: a `Now.attention.<key>` message and its values. `detail` is untrusted text. */
export interface AttentionText {
  key:
    | "permission"
    | "stuck"
    | "epicStopped"
    | "approval"
    | "holdFailure"
    | "holdApproval"
    | "holdRetry"
    | "tampered"
    | "retryLimit"
    | "backoff"
    | "ship";
  values: Record<string, string>;
}

export interface AttentionContext {
  runs?: readonly RunHealth[] | undefined;
  approvals?: BoardResponse["approvals"] | undefined;
  epics?: readonly EpicSummary[] | undefined;
  phaseLabel: (phase: string) => string;
}

/** The translatable text of one item, by its kind and the data it came from. The English `reason` is only a fallback for detail. */
export function describeAttention(
  item: AttentionItem,
  context: AttentionContext,
): AttentionText {
  const issue = item.issue ?? "";
  const epic = item.epic ?? "";
  switch (item.kind) {
    case "permission": {
      const run = context.runs?.find((r) => `permission:${r.id}` === item.id);
      return {
        key: "permission",
        values: {
          issue,
          action: run?.activity?.permission?.action ?? "",
        },
      };
    }
    case "stuck":
      return { key: "stuck", values: { issue, detail: item.reason } };
    case "epic-stopped":
      return { key: "epicStopped", values: { epic } };
    case "approval": {
      const approval = context.approvals?.find(
        (a) => `approval:${a.id}` === item.id,
      );
      const report = approval?.report;
      return {
        key: "approval",
        values: {
          issue,
          phase: report?.phase ?? "",
          to: report?.to ?? "",
          reason: report?.reason ?? "",
          hasReason: report?.reason ? "yes" : "no",
        },
      };
    }
    case "hold-failure":
      return { key: "holdFailure", values: { issue, detail: item.reason } };
    case "hold-approval":
      return { key: "holdApproval", values: { issue, detail: item.reason } };
    case "hold-retry":
      return { key: "holdRetry", values: { issue, detail: item.reason } };
    case "phase-wait":
      return {
        key:
          item.reason === "tampered"
            ? "tampered"
            : item.reason === "backoff"
              ? "backoff"
              : "retryLimit",
        values: {
          phase: context.phaseLabel(item.phase),
          action: item.action === "inspect-epic" ? "epic" : item.action,
          cause: item.cause ?? "legacy",
        },
      };
    case "ship": {
      const ship = context.epics?.find((e) => e.state.epic === item.epic)?.state
        .ship;
      const checks = (ship?.failing ?? [])
        .map((check) => check.name)
        .join(", ");
      return {
        key: "ship",
        values: {
          epic,
          failing: ship?.checks === "failing" ? "yes" : "no",
          checks: checks || "none",
          conflict: ship?.conflict ? "yes" : "no",
          base: ship?.baseCheck ? "yes" : "no",
        },
      };
    }
  }
}
