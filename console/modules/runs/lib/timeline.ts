import type { EpicSummary, RunHealth, RunRecord } from "opencode-factory/api";

import {
  runHealthStatus,
  runRecordStatus,
  type FactoryStatus,
} from "@/lib/factory/status";

/** One run as the timeline and the table draw it. */
export interface TimelineRun {
  id: string;
  issue: string;
  phase: string;
  startMs: number;
  /** Epoch ms. An active run ends at `now`. */
  endMs: number;
  active: boolean;
  status: FactoryStatus;
  transient: boolean;
  interrupted: boolean;
  /** The epic that owns the issue, when one does. */
  epic: string | undefined;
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

const ms = (iso: string | undefined): number => Date.parse(iso ?? "");

/** Active and finished runs, newest first. Runs without a usable start time are dropped. */
export function timelineRuns(
  active: readonly RunHealth[],
  recent: readonly RunRecord[],
  epics: readonly EpicSummary[] | undefined,
  now: number,
): TimelineRun[] {
  const owner = epicOfIssue(epics);
  const out: TimelineRun[] = [];
  for (const run of active) {
    const startMs = ms(run.startedAt);
    if (!Number.isFinite(startMs)) continue;
    out.push({
      id: run.id,
      issue: run.issue,
      phase: run.phase,
      startMs,
      endMs: Math.max(startMs, now),
      active: true,
      status: runHealthStatus(run),
      transient: false,
      interrupted: false,
      epic: owner.get(run.issue),
    });
  }
  const live = new Set(active.map((run) => run.id));
  for (const run of recent) {
    if (live.has(run.id)) continue;
    const startMs = ms(run.startedAt);
    if (!Number.isFinite(startMs)) continue;
    const end = ms(run.endedAt);
    out.push({
      id: run.id,
      issue: run.issue,
      phase: run.phase,
      startMs,
      endMs: Number.isFinite(end) ? Math.max(startMs, end) : startMs,
      active: false,
      status: runRecordStatus(run),
      transient: Boolean(run.transient),
      interrupted: Boolean(run.interrupted),
      epic: owner.get(run.issue),
    });
  }
  return out.sort((a, b) => b.startMs - a.startMs || a.id.localeCompare(b.id));
}

/** Runs that overlap `[from, to]`. */
export function inRange(
  runs: readonly TimelineRun[],
  from: number,
  to: number,
): TimelineRun[] {
  return runs.filter((run) => run.endMs >= from && run.startMs <= to);
}

export interface RunFilters {
  issue: string;
  phase: string;
  result: string;
  epic: string;
}

/** The URL filters. `result` is a status: running, passed, failed, transient, and so on. */
export function filterRuns(
  runs: readonly TimelineRun[],
  filters: RunFilters,
): TimelineRun[] {
  const needle = filters.issue.trim().toLowerCase();
  return runs.filter(
    (run) =>
      (!needle || run.issue.toLowerCase().includes(needle)) &&
      (!filters.phase || run.phase === filters.phase) &&
      (!filters.result || run.status === filters.result) &&
      (!filters.epic || run.epic === filters.epic),
  );
}

/**
 * Packs runs into lanes so no two runs in one lane overlap, taking the lowest lane free at each start. A lane
 * stands in for a run slot: the log does not record which slot a finished run held.
 * Returns the lane of each run id and the number of lanes.
 */
export function packLanes(runs: readonly TimelineRun[]): {
  lanes: Map<string, number>;
  count: number;
} {
  const ordered = [...runs].sort(
    (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id),
  );
  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();
  for (const run of ordered) {
    let lane = laneEnds.findIndex((end) => end <= run.startMs);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(run.endMs);
    } else {
      laneEnds[lane] = run.endMs;
    }
    lanes.set(run.id, lane);
  }
  return { lanes, count: laneEnds.length };
}

export interface TimelineRow {
  key: string;
  /** Shown on the first row of a group only; undefined on its further lanes. */
  label:
    { kind: "slot"; slot: number } | { kind: "epic"; epic: string } | undefined;
  runs: TimelineRun[];
}

/** Rows to draw: one per slot lane, or per epic one or more lanes (an epic's runs can overlap). */
export function timelineRows(
  runs: readonly TimelineRun[],
  by: "slot" | "epic",
): TimelineRow[] {
  const lanesOf = (members: readonly TimelineRun[]) => {
    const { lanes, count } = packLanes(members);
    return Array.from({ length: count }, (_, lane) =>
      members.filter((run) => lanes.get(run.id) === lane),
    );
  };
  if (by === "slot")
    return lanesOf(runs).map((members, lane) => ({
      key: `slot-${lane + 1}`,
      label: { kind: "slot", slot: lane + 1 },
      runs: members,
    }));
  const byEpic = new Map<string, TimelineRun[]>();
  for (const run of runs) {
    const key = run.epic ?? "";
    byEpic.set(key, [...(byEpic.get(key) ?? []), run]);
  }
  const keys = [...byEpic.keys()].sort((a, b) =>
    a === "" ? 1 : b === "" ? -1 : a.localeCompare(b),
  );
  return keys.flatMap((key) =>
    lanesOf(byEpic.get(key) ?? []).map((members, lane) => ({
      key: `epic-${key}-${lane}`,
      label: lane === 0 ? { kind: "epic" as const, epic: key } : undefined,
      runs: members,
    })),
  );
}

/** Left and width of a run as percents of `[from, to]`, clipped to the range. */
export function barPosition(
  run: Pick<TimelineRun, "startMs" | "endMs">,
  from: number,
  to: number,
): { left: number; width: number } {
  const total = Math.max(1, to - from);
  const start = Math.max(from, run.startMs);
  const end = Math.min(to, run.endMs);
  const left = ((start - from) / total) * 100;
  return { left, width: Math.max(0.5, ((end - start) / total) * 100) };
}
