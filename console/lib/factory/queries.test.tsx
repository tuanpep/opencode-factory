import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { appendTail, useEpicLog } from "./queries";

class FakeSource {
  static last: FakeSource | undefined;
  onmessage: ((event: MessageEvent<string>) => void) | undefined;
  onopen: (() => void) | undefined;
  onerror: (() => void) | undefined;
  ended: (() => void) | undefined;
  closed = false;
  constructor(public url: string) {
    FakeSource.last = this;
  }
  addEventListener(name: string, fn: () => void) {
    if (name === "end") this.ended = fn;
  }
  close() {
    this.closed = true;
  }
}

afterEach(() => vi.unstubAllGlobals());

test("useEpicLog reads the tail from the epic log stream", () => {
  vi.stubGlobal("EventSource", FakeSource);
  const { result, unmount } = renderHook(() => useEpicLog("bd-100"));
  const source = FakeSource.last as FakeSource;
  expect(source.url).toBe("/api/factory/epics/bd-100/log");
  expect(result.current.state).toBe("connecting");
  act(() => source.onopen?.());
  act(() =>
    source.onmessage?.({
      data: JSON.stringify("wave 1 started\n"),
    } as MessageEvent<string>),
  );
  act(() =>
    source.onmessage?.({
      data: JSON.stringify("<b>child</b> merged\n"),
    } as MessageEvent<string>),
  );
  expect(result.current).toEqual({
    text: "wave 1 started\n<b>child</b> merged\n",
    state: "streaming",
  });
  act(() => source.ended?.());
  expect(result.current.state).toBe("ended");
  unmount();
  expect(source.closed).toBe(true);
});

test("useEpicLog reports an unavailable log", () => {
  vi.stubGlobal("EventSource", FakeSource);
  const { result } = renderHook(() => useEpicLog("bd-100"));
  act(() => FakeSource.last?.onerror?.());
  expect(result.current.state).toBe("error");
});

test("appendTail keeps the newest characters", () => {
  expect(appendTail("abc", "def", 4)).toBe("cdef");
});
