import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  activeRuns,
  epics,
  runRecord,
  runs,
  trace,
} from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { RunDetails } from "./run-screen";
import { RunsScreen } from "./runs-screen";
import { appendLog } from "./run-log";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("lists active and recent runs", async () => {
  mockFactory({ "runs/active": activeRuns, "runs?limit=500": runs, epics });
  render(<RunsScreen />, { search: "view=table" });
  expect(await screen.findByText("bd-3")).toBeInTheDocument();
  expect(await screen.findByText(runRecord.id)).toBeInTheDocument();
  expect(screen.getByText("$0.42")).toBeInTheDocument();
  expect(screen.getByText("10.5k")).toBeInTheDocument();
});

test("run detail shows the session command with a copy button and a log that is text", async () => {
  class FakeSource {
    static last: FakeSource | undefined;
    onmessage: ((event: MessageEvent<string>) => void) | undefined;
    onopen: (() => void) | undefined;
    onerror: (() => void) | undefined;
    constructor(public url: string) {
      FakeSource.last = this;
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal("EventSource", FakeSource);
  mockFactory({ [`runs/${runRecord.id}/trace`]: trace });
  render(
    <RunDetails id={runRecord.id} active={undefined} record={runRecord} />,
  );
  expect(screen.getByText("opencode --session ses_abc")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  // The trace is the default tab; the log opens from its tab.
  expect(screen.getByRole("tab", { name: "Trace" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Log" }));
  expect(FakeSource.last?.url).toBe(`/api/factory/runs/${runRecord.id}/log`);

  const { act } = await import("@testing-library/react");
  act(() =>
    FakeSource.last?.onmessage?.({
      data: JSON.stringify("<b>bold</b> line"),
    } as MessageEvent<string>),
  );
  const log = document.querySelector('pre[aria-label="Log"]') as HTMLElement;
  expect(log.tagName).toBe("PRE");
  expect(log.textContent).toBe("<b>bold</b> line");
  expect(log.querySelector("b")).toBeNull();
});

test("appendLog keeps the newest characters", () => {
  expect(appendLog("abc", "def", 4)).toBe("cdef");
});
