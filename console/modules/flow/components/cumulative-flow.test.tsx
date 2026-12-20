import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { statsByDay } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { cfdRows } from "../lib/cumulative";
import { CumulativeFlow } from "./cumulative-flow";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("fills every phase for each day, oldest first", () => {
  const rows = cfdRows([...statsByDay.flow].reverse());
  expect(rows.map((row) => row.day)).toEqual([
    "2026-12-17",
    "2026-12-18",
    "2026-12-19",
  ]);
  expect(rows[2]).toEqual({
    day: "2026-12-19",
    intake: 1,
    triage: 0,
    planning: 0,
    building: 4,
    review: 0,
    done: 4,
  });
});

test("is collapsed until opened, then loads the stats and shows the latest counts", async () => {
  const fetcher = mockFactory({ "stats?since=7d&by=day": statsByDay });
  render(<CumulativeFlow />);
  const toggle = screen.getByRole("button", { name: "Cumulative flow" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  // Only the approver lock state loads, not the stats.
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes("stats")),
  ).toHaveLength(0);
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const latest = await screen.findByTestId("cfd-latest");
  expect(latest).toHaveTextContent("Building: 4");
  expect(latest).toHaveTextContent("Done: 4");
});

test("says so when the range has no flow", async () => {
  mockFactory({ "stats?since=7d&by=day": { ...statsByDay, flow: [] } });
  render(<CumulativeFlow defaultOpen />);
  expect(
    await screen.findByText("No flow recorded in this range."),
  ).toBeInTheDocument();
});
