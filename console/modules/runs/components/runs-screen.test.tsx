import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  activeRuns,
  board,
  epics,
  runRecord,
  runs,
  trace,
} from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { RunDetails, RunScreen } from "./run-screen";
import { RunsScreen } from "./runs-screen";
import { appendLog } from "./run-log";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: runRecord.id }),
}));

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

test("opens held run evidence outside the recent list from the exact phase board record", async () => {
  const held = {
    ...runRecord,
    result: "tampered" as const,
    error: "Integrity check stopped the run",
  };
  mockFactory({
    "runs/active": [],
    "runs?limit=500": [],
    board: { ...board, columns: { ...board.columns, building: [], done: [] } },
    "board?attention=1": {
      ...board,
      columns: {
        ...board.columns,
        done: [],
        building: board.columns.building.map((card) =>
          card.id === held.issue ? { ...card, lastRun: held } : card,
        ),
      },
    },
    [`runs/${held.id}/trace`]: trace,
  });
  render(<RunScreen />);
  expect(
    await screen.findByText(/Integrity check stopped the run/),
  ).toBeVisible();
  expect(screen.getByTestId("session-command")).toHaveTextContent("ses_abc");
});

test.each(["available", "legacy", "mismatched"])(
  "renders the session tab safely for %s transcript data",
  async (scenario) => {
    mockFactory({
      [`runs/${runRecord.id}/trace`]: trace,
      [`runs/${runRecord.id}/session`]:
        scenario === "legacy"
          ? undefined
          : {
              run: runRecord.id,
              session:
                scenario === "available" ? runRecord.session : "ses_other",
              status: "available",
              truncated: true,
              entries: [
                {
                  at: "2026-12-19T10:02:00.000Z",
                  kind: "tool",
                  tool: "read",
                  status: "ok",
                  output: "PRIVATE_OUTPUT",
                },
              ],
            },
    });
    render(
      <RunDetails id={runRecord.id} active={undefined} record={runRecord} />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Session" }));
    if (scenario === "available") {
      expect(
        await screen.findByRole("list", { name: "Session" }),
      ).toHaveTextContent("read");
      expect(
        screen.getByText("Only the beginning of the transcript is shown."),
      ).toBeVisible();
      expect(screen.queryByText("PRIVATE_OUTPUT")).not.toBeInTheDocument();
    } else {
      expect(
        await screen.findByText(
          "No session transcript is available for this run.",
        ),
      ).toBeVisible();
      expect(
        screen.queryByRole("list", { name: "Session" }),
      ).not.toBeInTheDocument();
    }
  },
);

test("a shadow-only run does not offer a session view or command", () => {
  const active = activeRuns[0];
  if (!active) throw new Error("Expected an active run fixture.");
  mockFactory({ [`runs/${active.id}/trace`]: trace });
  render(
    <RunDetails
      id={active.id}
      active={{ ...active, primaryStartedAt: null, session: "ses_shadow" }}
      record={undefined}
    />,
  );
  expect(
    screen.queryByRole("tab", { name: "Session" }),
  ).not.toBeInTheDocument();
  expect(screen.getByTestId("session-command")).not.toHaveTextContent(
    "ses_shadow",
  );
});

test("the session view hides the live run's raw summary", async () => {
  const active = activeRuns[0];
  if (!active) throw new Error("Expected an active run fixture.");
  const session = "ses_primary";
  mockFactory({ [`runs/${active.id}/trace`]: trace });
  render(
    <RunDetails
      id={active.id}
      active={{ ...active, session, stuck: "PRIVATE_PROBLEM" }}
      record={undefined}
    />,
  );
  expect(screen.getByText(/PRIVATE_PROBLEM/)).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Session" }));
  expect(
    await screen.findByText("No session transcript is available for this run."),
  ).toBeVisible();
  expect(screen.queryByText(/PRIVATE_PROBLEM/)).not.toBeInTheDocument();
});

test("does not substitute a different run found on the phase board", async () => {
  mockFactory({
    "runs/active": [],
    "runs?limit=500": [],
    "board?attention=1": {
      ...board,
      columns: {
        ...board.columns,
        done: [],
        building: board.columns.building.map((card) =>
          card.id === runRecord.issue
            ? {
                ...card,
                lastRun: { ...runRecord, id: "run-20261219080000-abc124" },
              }
            : card,
        ),
      },
    },
  });
  render(<RunScreen />);
  expect(await screen.findByText("No run with this ID.")).toBeVisible();
  expect(screen.queryByTestId("session-command")).toBeNull();
});

test("appendLog keeps the newest characters", () => {
  expect(appendLog("abc", "def", 4)).toBe("cdef");
});
