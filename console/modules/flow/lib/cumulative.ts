import type { StatsResponse } from "opencode-factory/api";

import { PHASE_COLUMNS } from "@/lib/factory/status";

export type FlowPhase = (typeof PHASE_COLUMNS)[number];

export type CfdRow = { day: string } & Record<FlowPhase, number>;

/** Per day, how many issues were in each phase, with every phase present (zero when none). */
export function cfdRows(flow: StatsResponse["flow"]): CfdRow[] {
  return [...flow]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((entry) => {
      const row = { day: entry.day } as CfdRow;
      for (const phase of PHASE_COLUMNS) row[phase] = entry.counts[phase] ?? 0;
      return row;
    });
}

/** The phase counts on the last day, for a reader who cannot see the chart. */
export function latestCounts(rows: readonly CfdRow[]) {
  const last = rows.at(-1);
  return last
    ? PHASE_COLUMNS.map((phase) => ({ phase, count: last[phase] }))
    : [];
}
