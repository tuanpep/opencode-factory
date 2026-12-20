import type { TraceSpan } from "opencode-factory/api";

import type { StreamEntry } from "@/lib/factory/events";

export const SPARK_MINUTES = 10;

/**
 * Activity counts per minute for the last `minutes`, oldest first. The trace seeds it (a span counts at its start);
 * the client event buffer adds `run.activity` events newer than the trace could know. Each bucket takes the larger.
 */
export function activitySeries(
  run: string,
  spans: readonly TraceSpan[] | undefined,
  events: readonly StreamEntry[],
  now: number,
  minutes: number = SPARK_MINUTES,
): number[] {
  const traced = new Array<number>(minutes).fill(0);
  const live = new Array<number>(minutes).fill(0);
  const bucket = (at: number) => {
    const ago = Math.floor((now - at) / 60_000);
    return ago >= 0 && ago < minutes ? minutes - 1 - ago : -1;
  };
  for (const span of spans ?? []) {
    const at = Date.parse(span.start ?? "");
    if (!Number.isFinite(at)) continue;
    const index = bucket(at);
    if (index >= 0) traced[index]! += 1;
  }
  for (const entry of events) {
    if (entry.event !== "run.activity") continue;
    const data = entry.data as { run?: string } | undefined;
    if (data?.run !== run) continue;
    const index = bucket(entry.at);
    if (index >= 0) live[index]! += 1;
  }
  return traced.map((count, index) => Math.max(count, live[index]!));
}
