"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type {
  ActiveRunsResponse,
  ApproverResponse,
  BoardResponse,
  CapacityResponse,
  EpicResponse,
  EpicsResponse,
  EventsResponse,
  HealthResponse,
  IssueResponse,
  OpenEpicsResponse,
  RunSessionResponse,
  RunsResponse,
  RunTraceResponse,
  StatsResponse,
} from "opencode-factory/api";

import { apiPath, FactoryError, getJson } from "./client";
import { keys } from "./keys";

// The stream keeps these fresh. The interval is a safety net for a stream that is down.
const SAFETY_REFETCH_MS = 30_000;

const options = {
  staleTime: 5_000,
  refetchInterval: SAFETY_REFETCH_MS,
} as const;

export function useHealth() {
  return useQuery({
    queryKey: keys.health(),
    queryFn: ({ signal }) => getJson<HealthResponse>(apiPath("health"), signal),
    ...options,
    refetchInterval: 15_000,
  });
}

export function useBoard(scope: "attention" | "unscoped" = "attention") {
  const attention = scope === "attention";
  return useQuery({
    queryKey: attention ? keys.board() : keys.boardUnscoped(),
    queryFn: ({ signal }) =>
      getJson<BoardResponse>(
        apiPath("board", attention ? { attention: 1 } : undefined),
        signal,
      ),
    ...options,
  });
}

export function useActiveRuns() {
  return useQuery({
    queryKey: keys.activeRuns(),
    queryFn: ({ signal }) =>
      getJson<ActiveRunsResponse>(apiPath("runs/active"), signal),
    ...options,
  });
}

export function useRuns(params: { issue?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: keys.runs(params.issue, params.limit),
    queryFn: ({ signal }) =>
      getJson<RunsResponse>(apiPath("runs", params), signal),
    ...options,
  });
}

export function useEpics() {
  return useQuery({
    queryKey: keys.epics(),
    queryFn: ({ signal }) => getJson<EpicsResponse>(apiPath("epics"), signal),
    ...options,
  });
}

/** Open Beads epics, including ones Factory has not started yet. */
export function useOpenEpics() {
  return useQuery({
    queryKey: keys.openEpics(),
    queryFn: ({ signal }) =>
      getJson<OpenEpicsResponse>(apiPath("open-epics"), signal),
    ...options,
  });
}

export function useEpic(id: string) {
  return useQuery({
    queryKey: keys.epic(id),
    queryFn: ({ signal }) =>
      getJson<EpicResponse>(apiPath(`epics/${encodeURIComponent(id)}`), signal),
    ...options,
  });
}

export function useIssue(id: string) {
  return useQuery({
    queryKey: keys.issues(id),
    queryFn: ({ signal }) =>
      getJson<IssueResponse>(
        apiPath(`issues/${encodeURIComponent(id)}`),
        signal,
      ),
    ...options,
  });
}

export function useEvents(params: { issue?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: keys.events(params.issue, params.limit),
    queryFn: ({ signal }) =>
      getJson<EventsResponse>(apiPath("events", params), signal),
    ...options,
  });
}

export function useCapacity() {
  return useQuery({
    queryKey: keys.capacity(),
    queryFn: ({ signal }) =>
      getJson<CapacityResponse>(apiPath("capacity"), signal),
    ...options,
  });
}

/** Whether approvals are on and whether this person has unlocked them. Never carries the code or the session secret. */
export function useApproverInfo() {
  return useQuery({
    queryKey: keys.approver(),
    queryFn: ({ signal }) =>
      getJson<ApproverResponse>(apiPath("approver"), signal),
    ...options,
    refetchInterval: 15_000,
  });
}

/** The limits from factory.json (`maxAttempts`, `ship.fixAttempts`), or undefined until the capacity read answers. */
export function useLimits(): CapacityResponse["limits"] | undefined {
  return useCapacity().data?.limits;
}

/** The run's spans. Pass `live` for an active run so the trace keeps refetching while it grows. */
export function useRunTrace(run: string, live = false, pollMs = 5_000) {
  return useQuery({
    queryKey: keys.trace(run),
    queryFn: ({ signal }) =>
      getJson<RunTraceResponse>(
        apiPath(`runs/${encodeURIComponent(run)}/trace`),
        signal,
      ),
    ...options,
    refetchInterval: live ? pollMs : false,
  });
}

/** A pre-session API returns 404; show that like a run without a recording. */
export function useRunSession(run: string, live: boolean) {
  return useQuery({
    queryKey: keys.session(run),
    queryFn: async ({ signal }) => {
      try {
        return await getJson<RunSessionResponse>(
          apiPath(`runs/${encodeURIComponent(run)}/session`),
          signal,
        );
      } catch (error) {
        if (error instanceof FactoryError && error.status === 404) {
          return { run, status: "unavailable" } satisfies RunSessionResponse;
        }
        throw error;
      }
    },
    ...options,
    refetchInterval: live ? 5_000 : false,
  });
}

export const LOG_TAIL_CAP = 200_000;

/** Appends a chunk and keeps the newest `cap` characters. */
export function appendTail(
  current: string,
  chunk: string,
  cap = LOG_TAIL_CAP,
): string {
  const next = current + chunk;
  return next.length > cap ? next.slice(next.length - cap) : next;
}

export type LogTailState = "connecting" | "streaming" | "ended" | "error";

/** Follows the tail of an epic's `factory auto` log over the proxied event stream, like the run log. The text is untrusted. */
export function useEpicLog(epic: string): {
  text: string;
  state: LogTailState;
} {
  const [tail, setTail] = useState<{
    epic: string;
    text: string;
    state: LogTailState;
  }>({ epic, text: "", state: "connecting" });
  useEffect(() => {
    const update = (change: (current: typeof tail) => Partial<typeof tail>) =>
      setTail((current) => {
        const base =
          current.epic === epic
            ? current
            : { epic, text: "", state: "connecting" as const };
        return { ...base, ...change(base) };
      });
    const source = new EventSource(
      apiPath(`epics/${encodeURIComponent(epic)}/log`),
    );
    source.onopen = () => update(() => ({ state: "streaming" }));
    source.onmessage = (message: MessageEvent<string>) => {
      try {
        const chunk: unknown = JSON.parse(message.data);
        if (typeof chunk === "string")
          update((current) => ({ text: appendTail(current.text, chunk) }));
      } catch {
        // Ignore a malformed chunk.
      }
    };
    source.addEventListener("end", () => {
      update(() => ({ state: "ended" }));
      source.close();
    });
    source.onerror = () => {
      update((current) => ({
        state: current.state === "ended" ? current.state : "error",
      }));
      source.close();
    };
    return () => source.close();
  }, [epic]);
  return tail.epic === epic
    ? { text: tail.text, state: tail.state }
    : { text: "", state: "connecting" };
}

/** Run counts, cost, durations, rework, and flow over a range (`24h`, `7d`, `30d`), by phase or by day. */
export function useStats(since: string, by: "phase" | "day" = "phase") {
  return useQuery({
    queryKey: keys.stats(since, by),
    queryFn: ({ signal }) =>
      getJson<StatsResponse>(apiPath("stats", { since, by }), signal),
    ...options,
    // The numbers move when runs end; the stream refetches on run.ended, and this is the safety net.
    refetchInterval: 60_000,
  });
}
