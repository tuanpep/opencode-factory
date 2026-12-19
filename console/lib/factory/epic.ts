import type { EpicView } from "opencode-factory/api";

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
