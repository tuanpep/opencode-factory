import type {
  Approval,
  FactoryEvent,
  IssueView,
  RunRecord,
} from "opencode-factory/api";

export type TimelineItem =
  | { kind: "event"; at: string; event: FactoryEvent }
  | { kind: "run"; at: string; run: RunRecord }
  | { kind: "approval"; at: string; approval: Approval };

/** Events, runs, and approvals of one issue, newest first. Items without a time sort last. */
export function buildTimeline(
  view: Pick<IssueView, "events" | "runs" | "approvals">,
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...view.events.map((event) => ({
      kind: "event" as const,
      at: event.at ?? event.ts ?? "",
      event,
    })),
    ...view.runs.map((run) => ({
      kind: "run" as const,
      at: run.startedAt,
      run,
    })),
    ...view.approvals.map((approval) => ({
      kind: "approval" as const,
      at: approval.requestedAt,
      approval,
    })),
  ];
  const time = (item: TimelineItem) => {
    const value = Date.parse(item.at);
    return Number.isFinite(value) ? value : -Infinity;
  };
  return items.sort((a, b) => time(b) - time(a));
}
