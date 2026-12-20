import { act, cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { LiveProvider } from "@/lib/factory/live";
import { epics } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { ActivityScreen } from "./activity-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const when = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const events = [
  {
    at: when(30),
    issue: "bd-101",
    phase: "building",
    outcome: "built",
    to: "review",
    agent: "worker",
    source: "factory_report",
  },
  {
    at: when(20),
    issue: "bd-9",
    phase: "planning",
    outcome: "plan-ready",
    to: "building",
    reason: "<i>looks fine</i>",
    agent: "person",
    source: "approval",
    approvedBy: "tuan",
  },
  {
    at: when(10),
    issue: "bd-100",
    outcome: "auto-start",
    agent: "person",
    source: "auto",
  },
];

test("seeds the feed newest first with who did it and renders reasons as text", async () => {
  mockFactory({ "events?limit=200": events, events, epics });
  render(<ActivityScreen />);
  const rows = await screen.findAllByText(/moved to|auto-start/);
  expect(rows.length).toBe(3);
  const kinds = [...document.querySelectorAll("[data-activity]")].map((el) =>
    el.getAttribute("data-actor"),
  );
  // bd-100 auto-start is the newest; its agent is a person.
  expect(kinds).toEqual(["person", "person", "agent"]);
  expect(
    screen.getByText(/bd-9 moved to building: plan-ready\. <i>looks fine<\/i>/),
  ).toBeInTheDocument();
  expect(document.querySelector("i")).toBeNull();
});

test("filters by actor and kind from the URL", async () => {
  mockFactory({ "events?limit=200": events, events, epics });
  render(<ActivityScreen />, { search: "actor=agent" });
  await screen.findByText(/bd-101 moved to review/);
  expect(document.querySelectorAll("[data-activity]")).toHaveLength(1);
  cleanup();
  render(<ActivityScreen />, { search: "kind=run" });
  expect(
    await screen.findByText("Nothing has happened yet."),
  ).toBeInTheDocument();
});

test("filters by epic using the epics list", async () => {
  mockFactory({ "events?limit=200": events, events, epics });
  render(<ActivityScreen />, { search: "epic=bd-100" });
  await screen.findByText(/bd-101 moved to review/);
  const row = document.querySelector("[data-activity]") as HTMLElement;
  expect(within(row).getByRole("link", { name: "bd-101" })).toHaveAttribute(
    "href",
    "/issues/bd-101",
  );
  expect(document.querySelectorAll("[data-activity]")).toHaveLength(1);
});

test("filters by issue", async () => {
  mockFactory({ "events?limit=200": events, events, epics });
  render(<ActivityScreen />, { search: "issue=bd-9" });
  await screen.findByText(/bd-9 moved to building/);
  expect(document.querySelectorAll("[data-activity]")).toHaveLength(1);
});

class FakeSource {
  static last: FakeSource | undefined;
  listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSource.last = this;
  }
  addEventListener(name: string, fn: (event: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn]);
  }
  close() {}
  emit(name: string, data: unknown, id: string) {
    for (const fn of this.listeners.get(name) ?? [])
      fn({
        data: JSON.stringify(data),
        lastEventId: id,
      } as MessageEvent<string>);
  }
}

test("appends live stream events, and a replay after a resync adds no duplicate", async () => {
  vi.stubGlobal("EventSource", FakeSource);
  mockFactory({ "events?limit=200": events, events, epics });
  render(
    <LiveProvider>
      <ActivityScreen />
    </LiveProvider>,
  );
  await screen.findByText(/bd-101 moved to review/);
  const stuck = { run: "run-1", issue: "bd-3", reason: "no output" };
  act(() => FakeSource.last?.emit("run.stuck", stuck, "41"));
  expect(
    await screen.findByText("Run for bd-3 is stuck: no output"),
  ).toBeInTheDocument();
  // The link resyncs and the server replays the same event; the seed refetches too.
  act(() => FakeSource.last?.emit("resync", undefined, "42"));
  act(() => FakeSource.last?.emit("run.stuck", stuck, "41"));
  await screen.findByText(/bd-101 moved to review/);
  expect(screen.getAllByText("Run for bd-3 is stuck: no output")).toHaveLength(
    1,
  );
  expect(document.querySelectorAll("[data-activity]")).toHaveLength(4);
  // A live board move is the same fact as the seeded line.
  act(() =>
    FakeSource.last?.emit(
      "phase.moved",
      { ...events[0], from: "building" },
      "43",
    ),
  );
  expect(document.querySelectorAll("[data-activity]")).toHaveLength(4);
});
