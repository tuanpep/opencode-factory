import type { RunHealth, RunRecord } from "opencode-factory/api";
import { expect, test } from "vitest";

import { activeRuns, epics, runRecord } from "@/test-utils/fixtures";

import {
  barPosition,
  filterRuns,
  inRange,
  packLanes,
  timelineRows,
  timelineRuns,
} from "./timeline";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const record = (
  id: string,
  startMin: number,
  endMin: number,
  extra: Partial<RunRecord> = {},
): RunRecord => ({
  ...runRecord,
  id,
  issue: `bd-${id}`,
  startedAt: at(startMin),
  endedAt: at(endMin),
  ...extra,
});

test("overlapping runs take separate lanes and a free lane is reused", () => {
  const runs = timelineRuns(
    [],
    [record("a", 60, 30), record("b", 50, 20), record("c", 25, 10)],
    undefined,
    NOW,
  );
  const { lanes, count } = packLanes(runs);
  expect(count).toBe(2);
  expect(lanes.get("a")).toBe(0);
  expect(lanes.get("b")).toBe(1);
  // c starts after a ended, so it reuses the first lane.
  expect(lanes.get("c")).toBe(0);
});

test("an active run extends to now and carries its status", () => {
  const active = activeRuns[0] as RunHealth;
  const now = Date.now();
  const [run] = timelineRuns([active], [], epics, now);
  expect(run?.endMs).toBe(now);
  expect(run?.active).toBe(true);
  expect(run?.status).toBe("stuck");
});

test("transient and interrupted runs keep their marks and status", () => {
  const runs = timelineRuns(
    [],
    [
      record("t", 40, 35, { result: "no-outcome", transient: true }),
      record("i", 30, 25, { result: "no-outcome", interrupted: true }),
    ],
    undefined,
    NOW,
  );
  const byId = Object.fromEntries(runs.map((run) => [run.id, run]));
  expect(byId.t).toMatchObject({ transient: true, status: "transient" });
  expect(byId.i).toMatchObject({ interrupted: true, status: "interrupted" });
});

test("rows are one per slot lane, or grouped by epic", () => {
  const runs = timelineRuns(
    [],
    [
      record("a", 60, 30, { issue: "bd-101" }),
      record("b", 50, 20, { issue: "bd-101" }),
      record("c", 15, 5, { issue: "bd-9" }),
    ],
    epics,
    NOW,
  );
  expect(timelineRows(runs, "slot").map((row) => row.key)).toEqual([
    "slot-1",
    "slot-2",
  ]);
  const rows = timelineRows(runs, "epic");
  expect(rows.map((row) => row.label)).toEqual([
    { kind: "epic", epic: "bd-100" },
    undefined,
    { kind: "epic", epic: "" },
  ]);
});

test("range and filters narrow the runs", () => {
  const runs = timelineRuns(
    [],
    [
      record("a", 600, 590),
      record("b", 50, 20, { phase: "review", issue: "bd-101" }),
      record("c", 15, 5, { result: "no-outcome" }),
    ],
    epics,
    NOW,
  );
  const hour = inRange(runs, NOW - 3_600_000, NOW);
  expect(hour.map((run) => run.id).sort()).toEqual(["b", "c"]);
  const none = { issue: "", phase: "", result: "", epic: "" };
  expect(
    filterRuns(hour, { ...none, phase: "review" }).map((r) => r.id),
  ).toEqual(["b"]);
  expect(
    filterRuns(hour, { ...none, result: "failed" }).map((r) => r.id),
  ).toEqual(["c"]);
  expect(
    filterRuns(hour, { ...none, epic: "bd-100" }).map((r) => r.id),
  ).toEqual(["b"]);
  expect(filterRuns(hour, { ...none, issue: "BD-C" }).map((r) => r.id)).toEqual(
    ["c"],
  );
});

test("bars are placed and clipped to the range", () => {
  const from = NOW - 3_600_000;
  expect(
    barPosition({ startMs: NOW - 1_800_000, endMs: NOW }, from, NOW),
  ).toEqual({ left: 50, width: 50 });
  const clipped = barPosition(
    { startMs: from - 600_000, endMs: from + 360_000 },
    from,
    NOW,
  );
  expect(clipped.left).toBe(0);
  expect(clipped.width).toBeCloseTo(10);
});
