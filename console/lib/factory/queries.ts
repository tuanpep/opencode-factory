"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  ActiveRunsResponse,
  BoardResponse,
  CapacityResponse,
  EpicResponse,
  EpicsResponse,
  EventsResponse,
  HealthResponse,
  IssueResponse,
  RunsResponse,
  RunTraceResponse,
} from "opencode-factory/api";

import { apiPath, getJson } from "./client";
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

export function useBoard() {
  return useQuery({
    queryKey: keys.board(),
    queryFn: ({ signal }) => getJson<BoardResponse>(apiPath("board"), signal),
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
