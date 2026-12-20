import type { RunRecord } from "opencode-factory/api";

import { isToday } from "@/lib/factory/format";

export interface Today {
  finished: number;
  /** Runs that reported an outcome, of those that finished and were not transient or interrupted. Undefined without any. */
  passRate: number | undefined;
  cost: number;
}

/** Today's finished runs from the runs list (the stats endpoint replaces this later). */
export function todaySummary(
  runs: readonly RunRecord[],
  now: Date = new Date(),
): Today {
  const finished = runs.filter(
    (run) => run.endedAt && isToday(run.endedAt, now),
  );
  const counted = finished.filter((run) => !run.transient && !run.interrupted);
  const passed = counted.filter((run) => run.result !== "no-outcome").length;
  return {
    finished: finished.length,
    passRate: counted.length ? passed / counted.length : undefined,
    cost: finished.reduce((sum, run) => sum + (run.usage?.cost ?? 0), 0),
  };
}
