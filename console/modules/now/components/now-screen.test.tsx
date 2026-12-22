import { useQueryClient } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  BoardResponse,
  CapacityResponse,
  RunHealth,
} from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { applyEvent } from "@/lib/factory/live";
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

test("requests phase attention and links to primary evidence or the issue", async () => {
  mockFactory({
    ...empty,
    "board?attention=1": {
      ...empty.board,
      // Neither unrelated run history nor a session mentioned in a log is evidence for bd-4.
      runs: board.runs.map((run) => ({
        ...run,
        issue: "bd-4",
        error: "Advisory review: ses_advisory",
      })),
      attention: [
        {
          issue: "bd-1",
          phase: "review",
          reason: "tampered",
          action: "inspect",
          runId: "run-20261219090000-abc123",
        },
        {
          issue: "bd-4",
          phase: "building",
          reason: "retry-limit",
          cause: "timeout",
          action: "retry",
        },
        {
          issue: "bd-5",
          phase: "building",
          reason: "backoff",
          cause: "interrupted",
          action: "wait",
          retryAt: new Date(Date.now() + 60_000).toISOString(),
        },
        {
          issue: "bd-6",
          phase: "building",
          reason: "backoff",
          cause: "transient",
          action: "wait",
          retryAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    } satisfies BoardResponse,
  });
  render(<NowScreen />);
  expect(
    await screen.findByRole("link", {
      name: /bd-1.*Review: integrity hold\. Inspect before retrying/,
    }),
  ).toHaveAttribute("href", "/runs/run-20261219090000-abc123");
  expect(
    screen.getByRole("link", {
      name: /bd-4.*Building: retry limit reached\. Primary run timed out\. Fix the cause, then retry from the terminal/,
    }),
  ).toHaveAttribute("href", "/issues/bd-4");
  expect(
    screen.getByRole("link", {
      name: /bd-5.*Primary run was interrupted\. Waiting before retry/,
    }),
  ).not.toHaveTextContent("terminal");
  expect(screen.queryByRole("link", { name: /bd-6/ })).toBeNull();
  expect(
    screen.getByRole("heading", { name: "Needs you 2" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  expect(screen.queryByText(/ses_advisory/)).toBeNull();
});

test("a classified Auto hold offers both epic guidance and primary run evidence in one row", async () => {
  mockFactory({
    ...empty,
    epics: epics.map((epic) => ({
      ...epic,
      state: {
        ...epic.state,
        children: Object.fromEntries(
          Object.entries(epic.state.children).map(([id, child]) => [
            id,
            {
              ...child,
              holdKind: "failure",
              hold: "2 review run(s) ended without an outcome; see factory status for logs.",
            },
          ]),
        ),
      },
    })),
    "board?attention=1": {
      ...empty.board,
      attention: [
        {
          issue: "bd-101",
          phase: "review",
          reason: "retry-limit",
          cause: "timeout",
          action: "inspect-epic",
          runId: "run-20261219090000-abc123",
        },
      ],
    } satisfies BoardResponse,
  });
  render(<NowScreen />);
  const epic = await screen.findByRole("link", {
    name: /bd-101.*Primary run timed out\. Inspect the epic/,
  });
  expect(epic).toHaveAttribute("href", "/epics/bd-100");
  expect(
    within(epic.closest("li")!).getByRole("link", {
      name: "Primary run for bd-101",
    }),
  ).toHaveAttribute("href", "/runs/run-20261219090000-abc123");
  expect(screen.queryByText(/ended without an outcome/)).toBeNull();
});

test("a backoff row expires without a board refetch", async () => {
  mockFactory({
    ...empty,
    "board?attention=1": {
      ...empty.board,
      attention: [
        {
          issue: "bd-5",
          phase: "building",
          reason: "backoff",
          cause: "transient",
          action: "wait",
          retryAt: new Date(Date.now() + 1500).toISOString(),
        },
      ],
    } satisfies BoardResponse,
  });
  render(<NowScreen />);
  await screen.findByRole("link", { name: /bd-5.*Waiting before retry/ });
  await waitFor(
    () => expect(screen.queryByRole("link", { name: /bd-5/ })).toBeNull(),
    { timeout: 4000 },
  );
});

test("in Vietnamese, an Auto-managed wait points to the epic, not a manual retry", async () => {
  mockFactory({
    ...empty,
    epics,
    "board?attention=1": {
      ...empty.board,
      attention: [
        {
          issue: "bd-102",
          phase: "building",
          reason: "retry-limit",
          action: "inspect-epic",
        },
      ],
    } satisfies BoardResponse,
  });
  render(<NowScreen />, { locale: "vi" });
  const link = await screen.findByRole("link", {
    name: /bd-102.*Đang xây dựng: đã hết lượt thử lại\. Kiểm tra epic/,
  });
  expect(link).toHaveAttribute("href", "/epics/bd-100");
  expect(link).not.toHaveTextContent("thử lại từ terminal");
});

test("a phase move refetches attention and removes the resolved wait", async () => {
  const activeBoard: BoardResponse = {
    ...empty.board,
    attention: [
      {
        issue: "bd-4",
        phase: "building",
        reason: "retry-limit",
        action: "retry",
      },
    ],
  };
  const routes = { ...empty, "board?attention=1": activeBoard };
  mockFactory(routes);
  function Screen() {
    const client = useQueryClient();
    return (
      <>
        <button
          onClick={() =>
            applyEvent(client, "phase.moved", {
              issue: "bd-4",
              from: "building",
              to: "review",
              outcome: "built",
              at: undefined,
              reason: undefined,
              session: undefined,
              agent: undefined,
              source: undefined,
              approvedBy: undefined,
            })
          }
        >
          Emit phase move
        </button>
        <NowScreen />
      </>
    );
  }
  render(<Screen />);
  const wait = { name: /bd-4.*retry limit reached/ };
  expect(await screen.findByRole("link", wait)).toBeInTheDocument();

  routes["board?attention=1"] = { ...activeBoard, attention: [] };
  fireEvent.click(screen.getByRole("button", { name: "Emit phase move" }));
  expect(await screen.findByText("Nothing needs you.")).toBeInTheDocument();
  expect(screen.queryByRole("link", wait)).toBeNull();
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
