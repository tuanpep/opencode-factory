import type { QueryKey } from "@tanstack/react-query";
import type {
  ApiEventMap,
  ApiEventName,
  RunActivityChanged,
  RunPermission,
  RunRetry,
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
  "run.permission",
  "run.retry",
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
      plan.invalidate.push(
        keys.board(),
        keys.issues(target),
        keys.epics(),
        keys.openEpics(),
        keys.epic(),
        keys.stats(),
      );
      break;
    }
    case "run.started":
    case "run.ended":
    case "run.stuck":
      plan.invalidate.push(
        keys.activeRuns(),
        keys.runsAll(),
        keys.issues(issue),
        keys.epic(),
      );
      // Slots are taken and freed by these two; a stuck run holds its slot.
      if (event !== "run.stuck")
        plan.invalidate.push(keys.capacity(), keys.board());
      if (event === "run.ended") {
        plan.invalidate.push(
          keys.stats(),
          keys.session(
            typeof payload.run === "string" ? payload.run : undefined,
          ),
        );
      }
      break;
    case "run.permission":
    case "run.retry":
      // Patched in place (see `patchRunState`); the trace gains a span, so refetch it. The epic detail shows
      // its children's live run state, which changes when a run waits or retries.
      plan.invalidate.push(
        keys.epic(),
        keys.trace(typeof payload.run === "string" ? payload.run : undefined),
      );
      break;
    case "run.activity":
      // Patched in place; the recent-runs list does not change while a run works.
      break;
    case "epic.ship": {
      const epic = typeof payload.epic === "string" ? payload.epic : undefined;
      plan.invalidate.push(keys.epics(), keys.openEpics(), keys.epic(epic));
      break;
    }
    case "epic.child": {
      const epic = typeof payload.epic === "string" ? payload.epic : undefined;
      plan.invalidate.push(
        keys.epics(),
        keys.openEpics(),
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

/** The active-run list with a run's permission wait or retry attempt set on its activity. */
export function patchRunState(
  list: RunHealth[] | undefined,
  change: RunPermission | RunRetry,
): RunHealth[] | undefined {
  if (!list || !list.some((run) => run.id === change.run)) return list;
  return list.map((run) => {
    if (run.id !== change.run || !run.activity) return run;
    const activity =
      "permission" in change
        ? {
            ...run.activity,
            state: "blocked" as const,
            permission: change.permission,
          }
        : {
            ...run.activity,
            state: "retrying" as const,
            retry: change.retry,
          };
    return { ...run, activity };
  });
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

/** The stream must be down this long before panels mark their data stale. */
export const STALE_AFTER_MS = 30_000;

/** How many stream events the client keeps for the Activity screen and sparklines. */
export const EVENT_BUFFER_SIZE = 500;

/** Connection state plus when the link went down and when an event last arrived (epoch milliseconds). */
export interface StreamState extends ConnectionState {
  downSince: number | undefined;
  lastEventAt: number | undefined;
}

export const initialStream: StreamState = {
  ...initialConnection,
  downSince: undefined,
  lastEventAt: undefined,
};

export type StreamSignal =
  (ConnectionSignal & { at: number }) | { type: "event"; at: number };

export function nextStream(
  state: StreamState,
  signal: StreamSignal,
): StreamState {
  if (signal.type === "event") return { ...state, lastEventAt: signal.at };
  const connection = nextConnection(state, signal);
  switch (signal.type) {
    case "open":
      return { ...state, ...connection, downSince: undefined };
    case "error":
      return {
        ...state,
        ...connection,
        downSince: state.downSince ?? signal.at,
      };
    case "retry":
      return { ...state, ...connection };
  }
}

/** True once the stream has been down for more than `STALE_AFTER_MS`. A link that never opened counts from its first failure. */
export function isStale(
  state: Pick<StreamState, "downSince">,
  now: number,
): boolean {
  return (
    state.downSince !== undefined && now - state.downSince >= STALE_AFTER_MS
  );
}

/** One stream event as the client saw it. */
export interface StreamEntry {
  id: string | undefined;
  event: ApiEventName;
  data: unknown;
  /** Epoch milliseconds the client received it. */
  at: number;
}

/** Appends an entry and keeps only the newest `max`. Returns a new array. */
export function pushEntry(
  buffer: readonly StreamEntry[],
  entry: StreamEntry,
  max: number = EVENT_BUFFER_SIZE,
): StreamEntry[] {
  const next = [...buffer, entry];
  return next.length > max ? next.slice(next.length - max) : next;
}
