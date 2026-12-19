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
  useReducer,
  useRef,
  type ReactNode,
} from "react";

import { BASE } from "./client";
import {
  EVENT_NAMES,
  initialConnection,
  nextConnection,
  patchActivity,
  planEvent,
  retryDelayMs,
  type Connection,
} from "./events";
import { keys } from "./keys";

const LiveContext = createContext<Connection>("connecting");

export function useConnection(): Connection {
  return useContext(LiveContext);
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
  const plan = planEvent(event, data);
  if (plan.all) void client.invalidateQueries({ queryKey: keys.root() });
  for (const queryKey of plan.invalidate)
    void client.invalidateQueries({ queryKey });
}

/** One shared EventSource to the proxied stream. It reconnects with `lastEventId` and refetches everything after a gap. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [state, dispatch] = useReducer(nextConnection, initialConnection);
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
        dispatch({ type: "open" });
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
          applyEvent(client, name, data as never);
        });
      }
      next.onerror = () => {
        // A failed handshake closes the source for good, so reconnect by hand with a growing delay.
        next.close();
        failures += 1;
        reconnected = true;
        dispatch({ type: "error" });
        timer = setTimeout(() => {
          dispatch({ type: "retry" });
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

  return (
    <LiveContext.Provider value={state.status}>{children}</LiveContext.Provider>
  );
}
