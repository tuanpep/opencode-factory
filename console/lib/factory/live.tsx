"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  ApiEventMap,
  ApiEventName,
  RunHealth,
} from "opencode-factory/api";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BASE } from "./client";
import {
  EVENT_NAMES,
  initialStream,
  isStale,
  nextStream,
  patchActivity,
  patchRunState,
  planEvent,
  pushEntry,
  retryDelayMs,
  STALE_AFTER_MS,
  type Connection,
  type StreamEntry,
} from "./events";
import { keys } from "./keys";

export interface StreamContextValue {
  status: Connection;
  /** Epoch milliseconds of the last stream event, if any arrived. */
  lastEventAt: number | undefined;
  /** Epoch milliseconds the stream went down, while it is down. */
  downSince: number | undefined;
  /** The newest stream events, oldest first, capped at `EVENT_BUFFER_SIZE`. */
  events: readonly StreamEntry[];
}

const LiveContext = createContext<StreamContextValue>({
  status: "connecting",
  lastEventAt: undefined,
  downSince: undefined,
  events: [],
});

export function useStream(): StreamContextValue {
  return useContext(LiveContext);
}

export function useConnection(): Connection {
  return useStream().status;
}

/** True while the stream has been down for more than 30 seconds: data on screen may be out of date. */
export function useStale(): boolean {
  const { downSince } = useStream();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (downSince === undefined) return;
    const wait = downSince + STALE_AFTER_MS - Date.now();
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, wait) + 1);
    return () => clearTimeout(timer);
  }, [downSince]);
  return isStale({ downSince }, now);
}

/** Applies one stream event to the query cache. */
export function applyEvent<K extends ApiEventName>(
  client: QueryClient,
  event: K,
  data: ApiEventMap[K],
): void {
  if (event === "run.activity") {
    client.setQueryData<RunHealth[] | undefined>(keys.activeRuns(), (list) =>
      patchActivity(list, data as ApiEventMap["run.activity"]),
    );
  }
  if (event === "run.permission" || event === "run.retry") {
    client.setQueryData<RunHealth[] | undefined>(keys.activeRuns(), (list) =>
      patchRunState(
        list,
        data as ApiEventMap["run.permission"] | ApiEventMap["run.retry"],
      ),
    );
  }
  const plan = planEvent(event, data);
  if (plan.all) void client.invalidateQueries({ queryKey: keys.root() });
  for (const queryKey of plan.invalidate)
    void client.invalidateQueries({ queryKey });
}

/** One shared EventSource to the proxied stream. It reconnects with `lastEventId` and refetches everything after a gap. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [state, dispatch] = useReducer(nextStream, initialStream);
  const [events, setEvents] = useState<readonly StreamEntry[]>([]);
  const lastId = useRef<string | undefined>(undefined);

  useEffect(() => {
    let source: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;
    let reconnected = false;

    const connect = () => {
      if (stopped) return;
      const query = lastId.current
        ? `?lastEventId=${encodeURIComponent(lastId.current)}`
        : "";
      const next = new EventSource(`${BASE}/stream${query}`);
      source = next;
      next.onopen = () => {
        failures = 0;
        dispatch({ type: "open", at: Date.now() });
        // Events may have fired while the link was down.
        if (reconnected)
          void client.invalidateQueries({ queryKey: keys.root() });
      };
      for (const name of EVENT_NAMES) {
        next.addEventListener(name, (message) => {
          const event = message as MessageEvent<string>;
          if (event.lastEventId) lastId.current = event.lastEventId;
          let data: unknown;
          try {
            data = event.data ? JSON.parse(event.data) : undefined;
          } catch {
            return;
          }
          const at = Date.now();
          dispatch({ type: "event", at });
          setEvents((buffer) =>
            pushEntry(buffer, {
              id: event.lastEventId || undefined,
              event: name,
              data,
              at,
            }),
          );
          applyEvent(client, name, data as never);
        });
      }
      next.onerror = () => {
        // A failed handshake closes the source for good, so reconnect by hand with a growing delay.
        next.close();
        failures += 1;
        reconnected = true;
        dispatch({ type: "error", at: Date.now() });
        timer = setTimeout(() => {
          dispatch({ type: "retry", at: Date.now() });
          connect();
        }, retryDelayMs(failures));
      };
    };

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      source?.close();
    };
  }, [client]);

  const value = useMemo<StreamContextValue>(
    () => ({
      status: state.status,
      lastEventAt: state.lastEventAt,
      downSince: state.downSince,
      events,
    }),
    [state.status, state.lastEventAt, state.downSince, events],
  );

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
