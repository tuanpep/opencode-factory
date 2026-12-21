import { act, cleanup, screen } from "@testing-library/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { render } from "@/test-utils/render";

import { STALE_AFTER_MS } from "./events";
import { LiveProvider, useStream } from "./live";

class FakeSource {
  static last: FakeSource | undefined;
  onopen: (() => void) | undefined;
  onerror: (() => void) | undefined;
  listeners = new Map<string, (event: MessageEvent<string>) => void>();
  closed = false;
  constructor(public url: string) {
    FakeSource.last = this;
  }
  addEventListener(name: string, listener: (e: MessageEvent<string>) => void) {
    this.listeners.set(name, listener);
  }
  emit(name: string, data: unknown, id = "1") {
    this.listeners.get(name)?.({
      data: JSON.stringify(data),
      lastEventId: id,
    } as MessageEvent<string>);
  }
  close() {
    this.closed = true;
  }
}

const query = { isPending: false, isError: false, data: "panel body" };

function Panel() {
  const { events, lastEventAt } = useStream();
  return (
    <>
      <span data-testid="count">{events.length}</span>
      <span data-testid="last">{lastEventAt ?? "none"}</span>
      <QueryBoundary query={query as unknown as UseQueryResult<string>}>
        {() => (
          <QueryBoundary query={query as unknown as UseQueryResult<string>}>
            {() => <p>panel body</p>}
          </QueryBoundary>
        )}
      </QueryBoundary>
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", FakeSource);
  FakeSource.last = undefined;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("marks a panel stale once the stream is down for 30 seconds, and clears it on reconnect", () => {
  render(
    <LiveProvider>
      <Panel />
    </LiveProvider>,
  );
  act(() => FakeSource.last?.onopen?.());
  expect(screen.queryByTestId("stale-marker")).toBeNull();

  act(() => FakeSource.last?.onerror?.());
  expect(screen.queryByTestId("stale-marker")).toBeNull();

  act(() => {
    vi.advanceTimersByTime(STALE_AFTER_MS - 1_000);
  });
  expect(screen.queryByTestId("stale-marker")).toBeNull();

  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  // Nested boundaries keep one marker for the panel, not one per query.
  expect(screen.getAllByTestId("stale-marker")).toHaveLength(1);
  expect(screen.getByTestId("stale-marker")).toHaveTextContent(
    "Stale: live updates are down",
  );
  expect(screen.getByText("panel body")).toBeInTheDocument();

  // The provider reconnects by hand; the new source opens.
  act(() => FakeSource.last?.onopen?.());
  expect(screen.queryByTestId("stale-marker")).toBeNull();
});

test("keeps stream events in a buffer of the newest 500", () => {
  render(
    <LiveProvider>
      <Panel />
    </LiveProvider>,
  );
  act(() => FakeSource.last?.onopen?.());
  act(() => {
    for (let n = 1; n <= 510; n++)
      FakeSource.last?.emit(
        "phase.moved",
        { issue: "bd-1", to: "review" },
        String(n),
      );
  });
  expect(screen.getByTestId("count")).toHaveTextContent("500");
  expect(screen.getByTestId("last")).not.toHaveTextContent("none");
});
