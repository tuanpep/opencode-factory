import type {
  EpicsResponse,
  RunHealth,
  StatsResponse,
} from "opencode-factory/api";

import { epicHasActiveRun } from "@/lib/factory/epic";
import { PHASE_COLUMNS } from "@/lib/factory/status";

type EpicSummary = EpicsResponse[number];

/** How far an epic has got: every planned child lands in exactly one bucket. */
export interface EpicProgress {
  epic: string;
  title: string;
  landed: number;
  building: number;
  held: number;
  dropped: number;
  /** Planned but not started yet. */
  waiting: number;
  total: number;
  running: boolean;
  stopped: boolean;
}

export function epicProgress(
  summary: EpicSummary,
  runs?: readonly RunHealth[],
): EpicProgress {
  const children = Object.values(summary.state.children ?? {});
  let landed = 0;
  let held = 0;
  let dropped = 0;
  let building = 0;
  for (const child of children) {
    if (child.merged) landed += 1;
    else if (child.dropped) dropped += 1;
    else if (child.hold) held += 1;
    else building += 1;
  }
  const planned = summary.state.planned?.length ?? 0;
  const waiting = Math.max(0, planned - children.length);
  return {
    epic: summary.state.epic,
    title: summary.state.title,
    landed,
    building,
    held,
    dropped,
    waiting,
    total: landed + building + held + dropped + waiting,
    running: summary.running,
    // A running child means the epic is active even while no auto process holds the epic lock.
    stopped: summary.stopped && !epicHasActiveRun(summary, runs),
  };
}

/** Epics that still have work: auto state says running. Finished epics live on Flow and Ship. */
export function epicsInProgress(
  list: readonly EpicSummary[],
  runs?: readonly RunHealth[],
): EpicProgress[] {
  return list
    .filter((summary) => summary.state.status === "running")
    .map((summary) => epicProgress(summary, runs))
    .sort((a, b) => a.epic.localeCompare(b.epic));
}

export type Pace = "fast" | "usual" | "slow" | "unknown";

/** Where a running issue is in the pipeline and how its run compares with recent runs of the same phase. */
export interface RunProgress {
  run: string;
  issue: string;
  phase: string;
  /** Index in PHASE_COLUMNS, -1 for a phase outside the pipeline. */
  step: number;
  elapsedSeconds: number;
  /** Median finished-run duration for this phase over the stats range. */
  typicalSeconds: number | null;
  slowSeconds: number | null;
  pace: Pace;
  /** The epic that owns the issue, when it is an epic child. */
  epic: string | undefined;
}

export function paceOf(
  elapsed: number,
  p50: number | null,
  p90: number | null,
): Pace {
  if (p50 === null || p50 <= 0) return "unknown";
  if (p90 !== null && elapsed > p90) return "slow";
  if (elapsed <= p50) return "fast";
  return "usual";
}

export function runsInProgress(
  runs: readonly RunHealth[],
  stats: StatsResponse | undefined,
  epics: readonly EpicSummary[] | undefined,
): RunProgress[] {
  const owner = new Map<string, string>();
  for (const summary of epics ?? []) {
    for (const issue of Object.keys(summary.state.children ?? {}))
      owner.set(issue, summary.state.epic);
    for (const issue of summary.state.planned ?? [])
      if (!owner.has(issue)) owner.set(issue, summary.state.epic);
  }
  const byPhase = new Map(
    (stats?.by === "phase" ? stats.groups : []).map((group) => [
      group.key,
      group.durationSeconds,
    ]),
  );
  return runs
    .map((run) => {
      const typical = byPhase.get(run.phase);
      const p50 = typical?.p50 ?? null;
      const p90 = typical?.p90 ?? null;
      return {
        run: run.id,
        issue: run.issue,
        phase: run.phase,
        step: (PHASE_COLUMNS as readonly string[]).indexOf(run.phase),
        elapsedSeconds: run.elapsedSeconds,
        typicalSeconds: p50,
        slowSeconds: p90,
        pace: paceOf(run.elapsedSeconds, p50, p90),
        epic: owner.get(run.issue),
      };
    })
    .sort(
      (a, b) =>
        b.elapsedSeconds - a.elapsedSeconds || a.issue.localeCompare(b.issue),
    );
}

/** Run time against the slow mark (p90, else twice the median), as 0–100 for a bar. */
export function paceFill(progress: RunProgress): number | undefined {
  const mark =
    progress.slowSeconds ??
    (progress.typicalSeconds ? progress.typicalSeconds * 2 : null);
  if (!mark) return undefined;
  return Math.min(100, Math.round((progress.elapsedSeconds / mark) * 100));
}
