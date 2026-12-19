import type { QueryKey } from "@tanstack/react-query";
import type {
  ApiEventMap,
  ApiEventName,
  RunActivityChanged,
  RunHealth,
} from "opencode-factory/api";

import { keys } from "./keys";

export const EVENT_NAMES: ApiEventName[] = [
  "phase.moved",
  "approval.requested",
  "approval.decided",
  "run.started",
  "run.ended",
  "run.activity",
  "run.stuck",
  "epic.child",
  "epic.ship",
  "resync",
];

export interface EventPlan {
  /** Refetch everything under `factory`. */
  all: boolean;
  invalidate: QueryKey[];
}

/** Which queries an event makes stale. `run.activity` is patched in place instead (see `patchActivity`). */
export function planEvent<K extends ApiEventName>(
  event: K,
  data: ApiEventMap[K],
): EventPlan {
  const plan: EventPlan = { all: false, invalidate: [] };
  const payload = (data ?? {}) as Record<string, unknown>;
  const issue = typeof payload.issue === "string" ? payload.issue : undefined;
  switch (event) {
    case "resync":
      plan.all = true;
      break;
    case "phase.moved":
    case "approval.requested":
    case "approval.decided": {
      const approval =
        event === "phase.moved"
          ? undefined
          : (data as ApiEventMap["approval.requested"]);
      const target = issue ?? approval?.report?.issue;
      plan.invalidate.push(keys.board(), keys.issues(target), keys.epics());
      break;
    }
    case "run.started":
    case "run.ended":
    case "run.stuck":
      plan.invalidate.push(
        keys.activeRuns(),
        keys.runsAll(),
        keys.issues(issue),
      );
      break;
    case "run.activity":
      // Patched in place; the recent-runs list does not change while a run works.
      break;
    case "epic.ship": {
      const epic = typeof payload.epic === "string" ? payload.epic : undefined;
      plan.invalidate.push(keys.epics(), keys.epic(epic));
      break;
    }
    case "epic.child": {
      const epic = typeof payload.epic === "string" ? payload.epic : undefined;
      plan.invalidate.push(
        keys.epics(),
        keys.epic(epic),
        keys.board(),
        keys.issues(issue),
      );
      break;
    }
  }
  return plan;
}

/** The active-run list with one run's activity replaced. Returns the same list when the run is not in it. */
export function patchActivity(
  list: RunHealth[] | undefined,
  change: RunActivityChanged,
): RunHealth[] | undefined {
  if (!list || !list.some((run) => run.id === change.run)) return list;
  return list.map((run) =>
    run.id === change.run ? { ...run, activity: change.activity } : run,
  );
}

export type Connection = "connecting" | "live" | "reconnecting" | "unreachable";

export type ConnectionSignal =
  { type: "open" } | { type: "error" } | { type: "retry" };

export interface ConnectionState {
  status: Connection;
  failures: number;
}

export const initialConnection: ConnectionState = {
  status: "connecting",
  failures: 0,
};

/** Three failures in a row mean factory serve is not reachable; fewer mean a reconnect is under way. */
export function nextConnection(
  state: ConnectionState,
  signal: ConnectionSignal,
): ConnectionState {
  switch (signal.type) {
    case "open":
      return { status: "live", failures: 0 };
    case "error": {
      const failures = state.failures + 1;
      return {
        status: failures >= 3 ? "unreachable" : "reconnecting",
        failures,
      };
    }
    case "retry":
      return state.status === "unreachable"
        ? state
        : {
            ...state,
            status: state.failures > 0 ? "reconnecting" : "connecting",
          };
  }
}

/** Seconds to wait before reconnect number `failures`: 1, 2, 4, 8, 15, 15, ... */
export function retryDelayMs(failures: number): number {
  return Math.min(15_000, 1000 * 2 ** Math.max(0, failures - 1));
}
