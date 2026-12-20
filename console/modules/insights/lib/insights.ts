import type { StatsResponse } from "opencode-factory/api";

import { PHASE_COLUMNS } from "@/lib/factory/status";

type Group = StatsResponse["groups"][number];

const phaseOrder = (key: string): number => {
  const index = (PHASE_COLUMNS as readonly string[]).indexOf(key);
  return index < 0 ? PHASE_COLUMNS.length : index;
};

/** Phase groups in pipeline order. */
export function phaseGroups(stats: StatsResponse): Group[] {
  return [...stats.groups].sort(
    (a, b) =>
      phaseOrder(a.key) - phaseOrder(b.key) || a.key.localeCompare(b.key),
  );
}

export const totalTokens = (group: Pick<Group, "tokens">): number =>
  group.tokens.input + group.tokens.output + group.tokens.reasoning;

/** Cost and tokens per day, oldest first. */
export function dayRows(stats: StatsResponse) {
  return [...stats.groups]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((group) => ({
      day: group.key,
      cost: Number(group.cost.toFixed(4)),
      tokens: totalTokens(group),
    }));
}

/** Outcome counts per phase. */
export function outcomeRows(stats: StatsResponse) {
  return phaseGroups(stats).map((group) => ({
    phase: group.key,
    passed: group.runs.passed,
    failed: group.runs.failed,
    noOutcome: group.runs.noOutcome,
    transient: group.runs.transient,
    interrupted: group.runs.interrupted,
  }));
}

/** Duration percentiles per phase, in minutes. Phases with no timed run are left out. */
export function durationRows(stats: StatsResponse) {
  return phaseGroups(stats)
    .filter((group) => group.durationSeconds.count > 0)
    .map((group) => ({
      phase: group.key,
      p50: Number(((group.durationSeconds.p50 ?? 0) / 60).toFixed(1)),
      p90: Number(((group.durationSeconds.p90 ?? 0) / 60).toFixed(1)),
    }));
}

/** Tool error rate per phase in percent, highest first. Phases with no tool call are left out. */
export function toolRows(stats: StatsResponse) {
  return phaseGroups(stats)
    .filter((group) => group.tools.calls > 0)
    .map((group) => ({
      phase: group.key,
      rate: Number((group.tools.rate * 100).toFixed(1)),
      errors: group.tools.errors,
      calls: group.tools.calls,
    }))
    .sort((a, b) => b.rate - a.rate || a.phase.localeCompare(b.phase));
}

export const percent = (rate: number): string =>
  `${Math.round(rate * 1000) / 10}%`;

/** Whether the range holds anything to chart. */
export function isEmptyRange(stats: StatsResponse): boolean {
  return (
    stats.total.runs.total === 0 &&
    stats.leadTime.count === 0 &&
    stats.humanWait.count === 0 &&
    stats.humanWait.pending === 0
  );
}

const GATE_ORDER = ["intake", "plan", "review", "done", "cancel"] as const;

/** Wait per approval gate in minutes, for gates that had a decided approval. */
export function gateRows(stats: StatsResponse) {
  return [...stats.gateWait]
    .filter((item) => item.count > 0)
    .sort((a, b) => GATE_ORDER.indexOf(a.gate) - GATE_ORDER.indexOf(b.gate))
    .map((item) => ({
      gate: item.gate,
      count: item.count,
      p50: Number(((item.p50 ?? 0) / 60).toFixed(1)),
      p90: Number(((item.p90 ?? 0) / 60).toFixed(1)),
    }));
}

/** Cost per day with one column per phase, phases in pipeline order and only those that cost something. */
export function costMatrix(stats: StatsResponse) {
  const phases = [
    ...new Set(stats.costByDayPhase.flatMap((row) => Object.keys(row.cost))),
  ]
    .filter((phase) =>
      stats.costByDayPhase.some((row) => (row.cost[phase] ?? 0) > 0),
    )
    .sort((a, b) => phaseOrder(a) - phaseOrder(b) || a.localeCompare(b));
  const rows = [...stats.costByDayPhase]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((row) => ({
      day: row.day,
      ...Object.fromEntries(
        phases.map((phase) => [
          phase,
          Number((row.cost[phase] ?? 0).toFixed(4)),
        ]),
      ),
    }));
  return { phases, rows };
}
