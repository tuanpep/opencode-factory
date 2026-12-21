import { cleanup, screen, within } from "@testing-library/react";
import type { CapacityResponse, RunHealth } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import {
  activeRuns,
  board,
  capacity,
  epics,
  statsByPhase,
  statsEmpty,
  trace,
} from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { NowScreen } from "./now-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const empty = {
  board: { ...board, approvals: [] },
  "runs/active": [],
  epics: [],
  "stats?since=7d&by=day": { ...statsEmpty, by: "day" },
  capacity: {
    ...capacity,
    slots: { ...capacity.slots, used: 0, holders: [] },
    epics: { running: 0, stopped: 0, total: 0 },
  } satisfies CapacityResponse,
};

test("shows quiet states for an empty factory", async () => {
  mockFactory(empty);
  render(<NowScreen />);
  expect(await screen.findByText("Nothing needs you.")).toBeInTheDocument();
  expect(screen.getByText("No agents running.")).toBeInTheDocument();
  expect(screen.getByText("No epics running.")).toBeInTheDocument();
  expect(document.querySelector('[data-capacity="slots"]')).toHaveTextContent(
    "0 of 4",
  );
  expect(document.querySelector('[data-today="finished"]')).toHaveTextContent(
    "0",
  );
});

test("ranks a permission wait first with its action and a link to the run", async () => {
  const run = activeRuns[0] as RunHealth;
  const waiting: RunHealth = {
    ...run,
    stuck: undefined,
    activity: {
      ...(run.activity as NonNullable<RunHealth["activity"]>),
      state: "blocked",
      permission: { action: "edit", resources: ["/etc"], at: run.startedAt },
    },
  };
  mockFactory({
    ...empty,
    "runs/active": [waiting],
    epics,
    [`runs/${run.id}/trace`]: trace,
  });
  render(<NowScreen />);
  const first = await screen.findByText(/Waiting on permission edit\./);
  const row = first.closest("[data-attention]") as HTMLElement;
  expect(row).toHaveAttribute("data-attention", "permission");
  // The whole row is one link to the run.
  expect(row.tagName).toBe("A");
  expect(row).toHaveAttribute("href", `/runs/${run.id}`);
  expect(within(row).getByText("bd-3")).toBeInTheDocument();
  // The stopped epic ranks after it.
  const kinds = Array.from(document.querySelectorAll("[data-attention]")).map(
    (el) => el.getAttribute("data-attention"),
  );
  expect(kinds[0]).toBe("permission");
  expect(kinds).toContain("epic-stopped");
  expect(screen.queryByRole("button", { name: /approve|reject/i })).toBeNull();
  const tile = await screen.findByTestId("running-row");
  expect(tile).toHaveAttribute("data-status", "permission");
});

test("marks a stuck run's tile and lists it in the queue", async () => {
  const run = activeRuns[0] as RunHealth;
  mockFactory({
    ...empty,
    "runs/active": activeRuns,
    [`runs/${run.id}/trace`]: trace,
  });
  render(<NowScreen />);
  expect(
    await screen.findByText(/Run is stuck: No output for 400 seconds/),
  ).toBeInTheDocument();
  const tile = await screen.findByTestId("running-row");
  expect(tile).toHaveAttribute("data-status", "stuck");
  expect(within(tile).getByText("bash")).toBeInTheDocument();
  expect(
    within(tile).getByText(/No output for 400 seconds/),
  ).toBeInTheDocument();
  expect(within(tile).getByTestId("sparkline")).toBeInTheDocument();
});

test("shows a full slot pool", async () => {
  mockFactory({
    ...empty,
    capacity: {
      ...capacity,
      slots: { ...capacity.slots, used: 4, limit: 4 },
    },
  });
  render(<NowScreen />);
  expect(await screen.findByText("Full")).toBeInTheDocument();
  expect(document.querySelector('[data-capacity="slots"]')).toHaveTextContent(
    "4 of 4",
  );
});

test("shows the pending approval", async () => {
  mockFactory({ ...empty, board, epics });
  render(<NowScreen />);
  expect(
    await screen.findByText(/Approval to move planning to building/),
  ).toBeInTheDocument();
});

test("shows an error when factory serve is not reachable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "x", code: "unreachable" }), {
          status: 502,
        }),
    ),
  );
  render(<NowScreen />);
  expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(
    "factory serve is not reachable",
  );
});

test("shows each running epic's progress with its runs' phase and pace", async () => {
  const run = activeRuns[0] as RunHealth;
  const [summary] = epics;
  if (!summary) throw new Error("fixture");
  const owning = {
    ...summary,
    state: {
      ...summary.state,
      planned: [...summary.state.planned, "bd-3"],
      children: {
        ...summary.state.children,
        "bd-3": {
          ...(summary.state.children["bd-101"] as NonNullable<
            (typeof summary.state.children)[string]
          >),
          issue: "bd-3",
          hold: undefined,
          holdKind: undefined,
        },
      },
    },
  };
  mockFactory({
    ...empty,
    "runs/active": [{ ...run, stuck: undefined }],
    epics: [owning],
    "stats?since=7d&by=phase": statsByPhase,
    [`runs/${run.id}/trace`]: trace,
  });
  render(<NowScreen />);
  const card = await screen.findByTestId("progress-epic");
  expect(card).toHaveAttribute("data-epic", "bd-100");
  expect(within(card).getByText("0 of 3 landed")).toBeInTheDocument();
  expect(within(card).getByText("1 building")).toBeInTheDocument();
  expect(within(card).getByText("1 held")).toBeInTheDocument();
  expect(within(card).getByText("1 waiting")).toBeInTheDocument();
  // The run is one row of the running table, not part of the epic block.
  const row = await screen.findByTestId("running-row");
  expect(within(card).queryByTestId("running-row")).toBeNull();
  expect(row).toHaveAttribute("data-pace", "usual");
  expect(
    within(row).getByRole("img", { name: "Step 4 of 6: Building" }),
  ).toBeInTheDocument();
  expect(
    within(row).getByText("Running 10m 0s, usual 5m 0s"),
  ).toBeInTheDocument();
});

test("marks a run slow past p90 in the running table", async () => {
  const run = activeRuns[0] as RunHealth;
  mockFactory({
    ...empty,
    "runs/active": [{ ...run, elapsedSeconds: 1200 }],
    "stats?since=7d&by=phase": statsByPhase,
    [`runs/${run.id}/trace`]: trace,
  });
  render(<NowScreen />);
  const row = await screen.findByTestId("running-row");
  await within(row).findByText("Slow");
  expect(row).toHaveAttribute("data-pace", "slow");
});

test("an active fix child clears stopped and ship attention", async () => {
  const run = activeRuns[0] as RunHealth;
  const [summary] = epics;
  if (!summary) throw new Error("fixture");
  const fix = {
    ...(summary.state.children["bd-101"] as NonNullable<
      (typeof summary.state.children)[string]
    >),
    issue: "bd-3",
    hold: undefined,
    holdKind: undefined,
  };
  const owning = {
    ...summary,
    stopped: true,
    state: {
      ...summary.state,
      planned: ["bd-3"],
      children: { "bd-3": fix },
      ship: {
        status: "fixing",
        checks: "failing",
        failing: [{ name: "build" }],
        conflict: true,
        fixIssue: "bd-3",
      },
    },
  };
  mockFactory({
    ...empty,
    "runs/active": [{ ...run, stuck: undefined }],
    epics: [owning],
    "stats?since=7d&by=phase": statsByPhase,
    [`runs/${run.id}/trace`]: trace,
  });
  render(<NowScreen />);
  expect(await screen.findByText("Nothing needs you.")).toBeInTheDocument();
  expect(screen.queryByText(/stopped/i)).toBeNull();
  expect(screen.queryByText("Failed")).toBeNull();
  const card = await screen.findByTestId("progress-epic");
  expect(within(card).queryByText("Stopped")).toBeNull();
  expect(document.querySelector('[data-capacity="epics"]')).toHaveTextContent(
    "1 running of 1",
  );
});

test("says once that an older factory serve lacks capacity and stats, and shows the rest", async () => {
  const inner = mockFactory(empty);
  // factory serve answers a bare "Not found." for an API path it does not have.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    /\/(capacity|stats)\b/.test(String(input))
      ? new Response(JSON.stringify({ error: "Not found." }), { status: 404 })
      : inner(input),
  );
  render(<NowScreen />);
  const bar = await screen.findByTestId("status-bar");
  const alert = await within(bar).findByRole("alert");
  expect(alert).toHaveTextContent("Restart factory serve");
  expect(within(bar).getAllByRole("alert")).toHaveLength(1);
  expect(await screen.findByText("Nothing needs you.")).toBeInTheDocument();
});
