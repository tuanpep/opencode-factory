import type {
  Approval,
  Board,
  ChildState,
  EpicSummary,
  RunHealth,
  RunRecord,
} from "opencode-factory/api";

import { isToday } from "./format";

export interface HeldChild {
  epic: string;
  epicTitle: string;
  child: ChildState;
}

export function pendingApprovals(board: Board): Approval[] {
  return board.approvals.filter((approval) => approval.status === "pending");
}

export function heldChildren(epics: EpicSummary[]): HeldChild[] {
  return epics.flatMap((summary) =>
    Object.values(summary.state.children)
      .filter((child) => child.hold && !child.merged && !child.dropped)
      .map((child) => ({
        epic: summary.state.epic,
        epicTitle: summary.state.title,
        child,
      })),
  );
}

export function openIssueCount(board: Board): number {
  const open = ["intake", "triage", "planning", "building", "review"] as const;
  return open.reduce(
    (sum, phase) => sum + (board.columns[phase]?.length ?? 0),
    0,
  );
}

/** Cost in USD of the runs that ended today, from the usage the session runner recorded. */
export function costToday(runs: RunRecord[], now: Date = new Date()): number {
  return runs.reduce(
    (sum, run) =>
      sum +
      (isToday(run.endedAt || run.startedAt, now) ? (run.usage?.cost ?? 0) : 0),
    0,
  );
}

export const stuckRuns = (runs: RunHealth[]): RunHealth[] =>
  runs.filter((run) => run.stuck);
export const stoppedEpics = (epics: EpicSummary[]): EpicSummary[] =>
  epics.filter((epic) => epic.stopped);
