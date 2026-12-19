import type { EpicSummary, EpicView } from "opencode-factory/api";

/** Status word for an epic list row. Matches the built-in monitor. */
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
