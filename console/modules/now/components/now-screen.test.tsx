import { cleanup, screen, within } from "@testing-library/react";
import type { CapacityResponse, RunHealth } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import {
  activeRuns,
  board,
  capacity,
  epics,
  runs,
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
  "runs?limit=200": [],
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
  expect(within(row).getByRole("link", { name: "bd-3" })).toHaveAttribute(
    "href",
    "/issues/bd-3",
  );
  expect(within(row).getByRole("link", { name: "Open" })).toHaveAttribute(
    "href",
    `/runs/${run.id}`,
  );
  // The stopped epic ranks after it.
  const kinds = Array.from(document.querySelectorAll("[data-attention]")).map(
    (el) => el.getAttribute("data-attention"),
  );
  expect(kinds[0]).toBe("permission");
  expect(kinds).toContain("epic-stopped");
  expect(screen.queryByRole("button", { name: /approve|reject/i })).toBeNull();
  const tile = await screen.findByTestId("agent-tile");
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
  const tile = await screen.findByTestId("agent-tile");
  expect(tile).toHaveAttribute("data-status", "stuck");
  expect(within(tile).getByText("Last tool: bash")).toBeInTheDocument();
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

test("shows the pending approval and today's runs", async () => {
  mockFactory({ ...empty, board, "runs?limit=200": runs, epics });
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
