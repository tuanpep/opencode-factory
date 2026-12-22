import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { useBoard } from "@/lib/factory/queries";
import {
  activeRuns,
  board,
  capacity,
  epics,
  openEpics,
} from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { FlowScreen } from "./flow-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const old = new Date(Date.now() - 3 * 3_600_000).toISOString();
const aged = {
  ...board,
  columns: {
    ...board.columns,
    building: board.columns.building.map((card) =>
      card.id === "bd-3"
        ? { ...card, lastEvent: { issue: "bd-3", at: old } }
        : card,
    ),
  },
};
const routes = {
  board: aged,
  epics,
  "open-epics": openEpics,
  "runs/active": activeRuns,
  capacity,
};

test("shows a lane per phase with counts, the oldest card's age, and card ages", async () => {
  mockFactory(routes);
  render(<FlowScreen />);
  const building = await screen.findByRole("group", { name: "Building" });
  expect(within(building).getAllByTestId("flow-card")).toHaveLength(2);
  expect(within(building).getByTestId("oldest-age")).toHaveTextContent(
    /Oldest 3h/,
  );
  const card = within(building)
    .getAllByTestId("flow-card")
    .find((c) => c.getAttribute("data-card") === "bd-3")!;
  expect(within(card).getByTestId("phase-age")).toHaveTextContent(/3h/);
  expect(within(card).getByTitle(/In phase 3h/)).toBeInTheDocument();
  // bd-1 has failed attempts; bd-3 has an agent running.
  expect(await screen.findByText("2 / 3 attempts")).toBeInTheDocument();
  expect(within(card).getByTestId("running-pulse")).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Canceled" })).toBeNull();
  expect(
    screen.getByRole("link", { name: /bd-3 Title of bd-3/ }),
  ).toHaveAttribute("href", "/issues/bd-3");
});

test("filters with ?q= and shows canceled on request", async () => {
  mockFactory(routes);
  render(<FlowScreen />, { search: "q=frontend&canceled=true" });
  const planning = await screen.findByRole("group", { name: "Planning" });
  expect(within(planning).getAllByTestId("flow-card")).toHaveLength(1);
  const building = screen.getByRole("group", { name: "Building" });
  expect(within(building).queryAllByTestId("flow-card")).toHaveLength(0);
  expect(screen.getByRole("group", { name: "Canceled" })).toBeInTheDocument();
});

test("keeps issue-wide run results and shows the current phase's attempt limit", async () => {
  mockFactory({
    ...routes,
    board: {
      ...aged,
      columns: {
        ...aged.columns,
        building: aged.columns.building.map((card) =>
          card.lastRun
            ? {
                ...card,
                lastRun: {
                  ...card.lastRun,
                  phase: "planning",
                  result: "no-outcome",
                },
              }
            : card,
        ),
      },
    },
    "board?attention=1": {
      ...aged,
      attention: [],
      columns: {
        ...aged.columns,
        building: aged.columns.building.map((card) => ({
          ...card,
          lastRun: undefined,
        })),
      },
    },
    capacity: {
      ...capacity,
      limits: {
        ...capacity.limits,
        phaseLimits: { building: { maxAttempts: 5 } },
      },
    },
  });
  function ScopedBoard() {
    const scoped = useBoard();
    return scoped.data?.attention ? <span>Scoped board loaded</span> : null;
  }
  render(
    <>
      <ScopedBoard />
      <FlowScreen />
    </>,
  );
  expect(await screen.findByText("Scoped board loaded")).toBeInTheDocument();
  expect(await screen.findByText("No outcome")).toBeInTheDocument();
  expect(await screen.findByText("2 / 5 attempts")).toBeInTheDocument();
});

test("groups cards into one swimlane per epic", async () => {
  mockFactory({
    ...routes,
    board: {
      ...aged,
      columns: {
        ...aged.columns,
        building: [
          { ...aged.columns.building[0]!, id: "bd-101" },
          ...aged.columns.building,
        ],
      },
    },
  });
  render(<FlowScreen />, { search: "group=epic" });
  const lane = await screen.findByText("Console epic");
  expect(lane).toBeInTheDocument();
  const swimlanes = document.querySelectorAll("[data-swimlane]");
  expect([...swimlanes].map((el) => el.getAttribute("data-swimlane"))).toEqual([
    "bd-100",
    "none",
  ]);
  expect(
    within(swimlanes[0] as HTMLElement).getAllByTestId("flow-card"),
  ).toHaveLength(1);
});

test("lists open epics, including ones Factory has not started", async () => {
  mockFactory(routes);
  render(<FlowScreen />);
  const panel = await screen.findByTestId("open-epics");
  expect(within(panel).getByText("Open epics")).toBeInTheDocument();
  expect(within(panel).getByText("2")).toBeInTheDocument();
  const queued = panel.querySelector(
    '[data-open-epic="bd-200"]',
  ) as HTMLElement;
  expect(within(queued).getByText("Queued")).toBeInTheDocument();
  expect(within(queued).getByText("2 open of 3 children")).toBeInTheDocument();
  expect(within(queued).getByRole("link", { name: "bd-200" })).toHaveAttribute(
    "href",
    "/epics/bd-200",
  );
  const started = panel.querySelector(
    '[data-open-epic="bd-100"]',
  ) as HTMLElement;
  expect(within(started).getByText("Stopped")).toBeInTheDocument();
  expect(within(started).getByText("1 open of 2 children")).toBeInTheDocument();
});

test("the group control switches to swimlanes", async () => {
  mockFactory(routes);
  render(<FlowScreen />);
  await screen.findByRole("group", { name: "Building" });
  fireEvent.click(screen.getByLabelText("Epic"));
  expect(await screen.findByText("No epic")).toBeInTheDocument();
});
