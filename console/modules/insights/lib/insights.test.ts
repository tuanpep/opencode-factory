import { expect, test } from "vitest";

import { statsByDay, statsByPhase, statsEmpty } from "@/test-utils/fixtures";

import {
  costMatrix,
  dayRows,
  durationRows,
  gateRows,
  isEmptyRange,
  outcomeRows,
  percent,
  toolRows,
} from "./insights";

test("cost and tokens come per day, oldest first", () => {
  expect(
    dayRows({ ...statsByDay, groups: [...statsByDay.groups].reverse() }),
  ).toEqual([
    { day: "2026-12-17", cost: 1, tokens: 105_000 },
    { day: "2026-12-18", cost: 0.5, tokens: 105_000 },
    { day: "2026-12-19", cost: 1.5, tokens: 105_000 },
  ]);
});

test("phases follow the pipeline order", () => {
  const reversed = {
    ...statsByPhase,
    groups: [...statsByPhase.groups].reverse(),
  };
  expect(outcomeRows(reversed).map((row) => row.phase)).toEqual([
    "planning",
    "building",
    "review",
  ]);
  expect(outcomeRows(statsByPhase)[0]).toMatchObject({
    passed: 6,
    failed: 2,
    noOutcome: 1,
    transient: 1,
  });
});

test("durations are minutes and tool errors sort by rate", () => {
  expect(durationRows(statsByPhase)[0]).toEqual({
    phase: "planning",
    p50: 5,
    p90: 15,
  });
  expect(toolRows(statsByPhase).map((row) => row.phase)).toEqual([
    "building",
    "planning",
    "review",
  ]);
  expect(toolRows(statsByPhase)[0]).toMatchObject({ rate: 10, errors: 8 });
});

test("an empty range is detected", () => {
  expect(isEmptyRange(statsEmpty)).toBe(true);
  expect(isEmptyRange(statsByPhase)).toBe(false);
  expect(percent(0.25)).toBe("25%");
  expect(percent(0.0833)).toBe("8.3%");
});

test("gate waits are in minutes, in gate order, and skip idle gates", () => {
  const reversed = {
    ...statsByPhase,
    gateWait: [...statsByPhase.gateWait].reverse(),
  };
  expect(gateRows(reversed)).toEqual([
    { gate: "intake", count: 2, p50: 10, p90: 30 },
    { gate: "plan", count: 1, p50: 60, p90: 60 },
  ]);
});

test("the cost matrix keeps phases that cost something, in pipeline order", () => {
  expect(costMatrix(statsByDay)).toEqual({
    phases: ["planning", "building", "review"],
    rows: [
      { day: "2026-12-17", planning: 0.5, building: 0.5, review: 0 },
      { day: "2026-12-18", planning: 0, building: 0.5, review: 0 },
      { day: "2026-12-19", planning: 0, building: 1, review: 0.5 },
    ],
  });
  expect(
    costMatrix({
      ...statsByDay,
      costByDayPhase: [{ day: "2026-12-17", cost: { building: 0 } }],
    }).phases,
  ).toEqual([]);
});
