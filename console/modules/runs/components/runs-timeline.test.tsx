import { cleanup, screen, within } from "@testing-library/react";
import type { RunRecord } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { activeRuns, epics, runRecord, runs } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { timelineRuns } from "../lib/timeline";
import { RunsScreen } from "./runs-screen";
import { RunsTimeline } from "./runs-timeline";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = Date.now();
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const rec = (
  id: string,
  a: number,
  b: number,
  extra: Partial<RunRecord> = {},
) =>
  ({
    ...runRecord,
    id,
    issue: `bd-${id}`,
    startedAt: at(a),
    endedAt: at(b),
    ...extra,
  }) as RunRecord;

test("draws one row per overlapping lane and links each bar to its run", () => {
  const list = timelineRuns(
    [],
    [
      rec("run-a", 50, 30),
      rec("run-b", 40, 20, { result: "no-outcome", transient: true }),
      rec("run-c", 15, 5, { result: "no-outcome", interrupted: true }),
    ],
    undefined,
    NOW,
  );
  render(
    <RunsTimeline runs={list} from={NOW - 3_600_000} to={NOW} group="slot" />,
  );
  const timeline = screen.getByTestId("runs-timeline");
  expect(timeline.querySelectorAll("[data-row]")).toHaveLength(2);
  const bar = (id: string) =>
    timeline.querySelector(`[data-run="${id}"]`) as HTMLElement;
  expect(bar("run-a")).toHaveAttribute("href", "/runs/run-a");
  expect(bar("run-b")).toHaveAttribute("data-transient", "true");
  expect(bar("run-c")).toHaveAttribute("data-interrupted", "true");
  expect(bar("run-a").closest("[data-row]")).not.toBe(
    bar("run-b").closest("[data-row]"),
  );
  expect(
    within(timeline).getByRole("link", {
      name: /bd-run-b, building, Transient/,
    }),
  ).toBeInTheDocument();
});

test("says so when no run falls in the range", () => {
  render(<RunsTimeline runs={[]} from={0} to={1} group="slot" />);
  expect(screen.getByText("No runs in this range.")).toBeInTheDocument();
});

test("the screen opens on the timeline and filters from the URL", async () => {
  mockFactory({ "runs/active": activeRuns, "runs?limit=500": runs, epics });
  render(<RunsScreen />, { search: "phase=review" });
  expect(await screen.findByText("No runs in this range.")).toBeInTheDocument();
  cleanup();
  render(<RunsScreen />, { search: "phase=building" });
  const timeline = await screen.findByTestId("runs-timeline");
  expect(timeline.querySelectorAll("[data-run]").length).toBeGreaterThan(0);
});
