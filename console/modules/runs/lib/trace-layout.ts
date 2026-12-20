import type { TraceSpan } from "opencode-factory/api";

export interface TraceRow {
  span: TraceSpan;
  /** Percent of the axis from the left edge. */
  left: number;
  /** Percent of the axis. At least `MIN_WIDTH` so a quick call stays visible. */
  width: number;
  /** The span has no end: it is still going (or the run ended while it waited). */
  open: boolean;
  /** Tool calls sit under their step. */
  depth: 0 | 1;
}

export interface TraceLayout {
  rows: TraceRow[];
  /** The quiet stretch after the last span, drawn to now for an active run. */
  tail: { left: number; width: number; ms: number } | undefined;
  /** Epoch milliseconds at the left and right edge. */
  startMs: number;
  endMs: number;
}

export const MIN_WIDTH = 0.6;

const at = (iso: string | undefined): number | undefined => {
  const value = Date.parse(iso ?? "");
  return Number.isFinite(value) ? value : undefined;
};

/** Places spans on one time axis. An active run's axis runs to `now`, and open spans run to it. */
export function traceLayout(
  spans: readonly TraceSpan[],
  { now, active }: { now: number; active: boolean },
): TraceLayout {
  const times = spans
    .flatMap((span) => [at(span.start), at(span.end)])
    .filter((value): value is number => value !== undefined);
  if (times.length === 0)
    return { rows: [], tail: undefined, startMs: now, endMs: now };
  const startMs = Math.min(...times);
  const lastSpanMs = Math.max(...times);
  const endMs = active ? Math.max(lastSpanMs, now) : lastSpanMs;
  const total = Math.max(1, endMs - startMs);
  const pct = (ms: number) => ((ms - startMs) / total) * 100;

  const rows = spans.map((span): TraceRow => {
    const start = at(span.start) ?? startMs;
    const end = at(span.end);
    const open = end === undefined;
    const stop = end ?? (active ? endMs : start);
    return {
      span,
      left: Math.min(100 - MIN_WIDTH, pct(start)),
      width: Math.max(MIN_WIDTH, pct(Math.max(start, stop)) - pct(start)),
      open,
      depth: span.parent ? 1 : 0,
    };
  });
  const tailMs = endMs - lastSpanMs;
  const hasOpen = rows.some((row) => row.open);
  const tail =
    active && !hasOpen && tailMs > 0
      ? {
          left: pct(lastSpanMs),
          width: pct(endMs) - pct(lastSpanMs),
          ms: tailMs,
        }
      : undefined;
  return { rows, tail, startMs, endMs };
}

/** How a span is drawn. Errors are red, retry waits are hatched orange, permission waits are hatched red. */
export type SpanLook = "step" | "tool" | "error" | "retry" | "permission";

export function spanLook(span: TraceSpan): SpanLook {
  if (span.kind === "retry") return "retry";
  if (span.kind === "permission") return "permission";
  if (span.kind === "error" || span.status === "error") return "error";
  return span.kind === "step" ? "step" : "tool";
}
