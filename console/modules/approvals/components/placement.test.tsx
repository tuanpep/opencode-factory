import { cleanup, screen, waitFor, within } from "@testing-library/react";
import type { Approval } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { fromFactoryEvent, fromStreamEntry } from "@/modules/activity/lib/feed";
import { ActivityList } from "@/modules/activity/components/activity-screen";
import { FlowScreen } from "@/modules/flow/components/flow-screen";
import { IssueDetails } from "@/modules/issues/components/issue-screen";
import { NowScreen } from "@/modules/now/components/now-screen";
import {
  activeRuns,
  approval,
  board,
  capacity,
  epics,
  issue,
  statsEmpty,
} from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const unlocked = {
  enabled: true,
  locked: false,
  session: { expiresAt: new Date(Date.now() + 600_000).toISOString() },
  channels: ["code"],
};
const locked = { enabled: true, locked: true, channels: ["code"] };
const off = { enabled: false, locked: false, channels: ["code"] };

const nowRoutes = (approver: unknown, runs: unknown = []) => ({
  approver,
  board,
  "runs/active": runs,
  epics: [],
  "stats?since=7d&by=day": { ...statsEmpty, by: "day" },
  capacity,
});

test("Now puts Approve and Reject beside the pending approval, outside its link", async () => {
  mockFactory(nowRoutes(unlocked));
  render(<NowScreen />);
  const group = await screen.findByRole("group", { name: "Decide bd-2" });
  expect(
    within(group).getByRole("button", { name: "Approve" }),
  ).toBeInTheDocument();
  const row = document.querySelector(
    '[data-attention="approval"]',
  ) as HTMLElement;
  expect(row.tagName).toBe("A");
  expect(row.contains(group)).toBe(false);
});

test("Now hides the buttons while approvals are off", async () => {
  mockFactory(nowRoutes(off));
  render(<NowScreen />);
  await screen.findByText(/Approval to move planning to building/);
  await screen.findByTestId("lock-chip").catch(() => undefined);
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

test("Now says the run is active instead of offering a decision", async () => {
  const run = { ...activeRuns[0], issue: "bd-2" };
  mockFactory(nowRoutes(unlocked, [run]));
  render(<NowScreen />);
  expect(await screen.findByTestId("run-active-note")).toBeInTheDocument();
});

test("Flow offers the buttons on a card waiting for approval and only there", async () => {
  mockFactory({ approver: locked, board, epics, "runs/active": [], capacity });
  render(<FlowScreen />);
  const cards = await screen.findAllByTestId("flow-card");
  const waiting = cards.find((c) => c.getAttribute("data-card") === "bd-2")!;
  await waitFor(() =>
    expect(
      within(waiting).getByRole("button", { name: "Approve" }),
    ).toBeDisabled(),
  );
  const other = cards.find((c) => c.getAttribute("data-card") === "bd-3")!;
  expect(within(other).queryByRole("button", { name: "Approve" })).toBeNull();
});

const decided = (channel: Approval["channel"]): Approval => ({
  ...approval,
  status: "approved",
  decidedAt: new Date().toISOString(),
  decidedBy: "tuan",
  channel,
});

test("Activity shows the channel of a decision", () => {
  const items = [
    fromStreamEntry({
      id: "1",
      event: "approval.decided",
      data: decided("console"),
      at: Date.now(),
    } as never),
    fromFactoryEvent({
      at: new Date().toISOString(),
      issue: "bd-9",
      to: "building",
      outcome: "plan-ready",
      approvedBy: "tuan",
      channel: "terminal",
    }),
  ].flatMap((item) => (item ? [item] : []));
  render(<ActivityList items={items} />);
  expect(screen.getByText("Decided by: Console")).toBeInTheDocument();
  expect(screen.getByText("Decided by: Terminal")).toBeInTheDocument();
});

test("the issue timeline shows the channel of an approval", () => {
  mockFactory({ approver: off });
  render(
    <IssueDetails
      view={{ ...issue, approvals: [decided("auto")], events: [], runs: [] }}
    />,
  );
  expect(screen.getByText("Decided by: Auto")).toBeInTheDocument();
});
