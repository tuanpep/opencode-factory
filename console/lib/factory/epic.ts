import type {
  ChildState,
  EpicSummary,
  EpicView,
  RunHealth,
} from "opencode-factory/api";

import { childStatus, runHealthStatus } from "./status";

/** True while one of the epic's children (or its pull request fix child) has an active run. */
export function epicHasActiveRun(
  summary: EpicSummary,
  runs: readonly RunHealth[] | undefined,
): boolean {
  if (!runs || runs.length === 0) return false;
  const { state } = summary;
  const fixIssue = state.ship?.fixIssue;
  return runs.some(
    (run) =>
      run.issue in state.children ||
      state.planned?.includes(run.issue) === true ||
      (fixIssue !== undefined && run.issue === fixIssue),
  );
}

/** Status word for an epic list row. */
export function epicStatus(summary: EpicSummary): string {
  if (summary.stopped) return "stopped";
  if (summary.running) return "running";
  return summary.state.status === "finished" ? "finished" : "idle";
}

/** Status word for an epic detail heading. */
export function epicViewStatus(view: EpicView): string {
  if (view.stopped) return "stopped";
  if (view.running) return "running";
  if (view.state?.status === "finished") return "finished";
  return view.state ? "idle" : "not approved";
}

export type EpicRow = EpicView["rows"][number];

/** Rows grouped by wave, in wave order. Rows without a wave come last under `undefined`. */
export function groupByWave(
  rows: EpicRow[],
): { wave: number | undefined; rows: EpicRow[] }[] {
  const groups = new Map<number | undefined, EpicRow[]>();
  for (const row of rows)
    groups.set(row.wave, [...(groups.get(row.wave) ?? []), row]);
  return [...groups.entries()]
    .sort(([a], [b]) => (a === undefined ? 1 : b === undefined ? -1 : a - b))
    .map(([wave, list]) => ({ wave, rows: list }));
}

/** Factory's own retry of a passing-failure hold: it waits this long, doubling per retry (see `retryHolds` in the plugin). */
export const HOLD_RETRY_BASE_MS = 60_000;
export const MAX_HOLD_RETRIES = 3;

/** Epoch ms Factory will clear a retryable hold, or undefined for other holds or when the retries are used up. */
export function holdRetryAt(child: ChildState): number | undefined {
  if (!child.hold || !child.holdRetry) return undefined;
  const retries = child.holdRetries ?? 0;
  if (retries >= MAX_HOLD_RETRIES) return undefined;
  const held = Date.parse(child.heldAt ?? "");
  return Number.isFinite(held)
    ? held + HOLD_RETRY_BASE_MS * 2 ** retries
    : undefined;
}

/** Status of a child node: its hold or merge, else its run, else the word the API gave. */
export function rowStatus(row: EpicRow): string {
  if (row.child && (row.child.merged || row.child.dropped || row.child.hold))
    return childStatus(row.child);
  if (row.run) return runHealthStatus(row.run);
  return row.child ? childStatus(row.child) : row.status;
}

/** Children still to merge, in the order they merge: by wave, then ID. Held children stay in line. */
export function mergeQueue(rows: readonly EpicRow[]): EpicRow[] {
  return rows
    .filter((row) => !row.child?.merged && !row.child?.dropped)
    .filter((row) => row.status !== "merged" && row.status !== "closed")
    .sort(
      (a, b) =>
        (a.wave ?? Number.MAX_SAFE_INTEGER) -
          (b.wave ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id),
    );
}

/** Issue to the epic that lists it, from the epics' planned lists and children. */
export function epicOfIssue(
  epics: readonly EpicSummary[] | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const summary of epics ?? []) {
    const epic = summary.state.epic;
    for (const issue of summary.state.planned ?? []) map.set(issue, epic);
    for (const issue of Object.keys(summary.state.children))
      map.set(issue, epic);
  }
  return map;
}
