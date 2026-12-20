import { expect, test } from "vitest";

import { board, epics } from "@/test-utils/fixtures";

import { cardAgeSeconds, filterCards, laneStats, swimlanes } from "./lanes";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const aged = (id: string, minutesAgo: number) => ({
  ...board.columns.building[0]!,
  id,
  lastEvent: {
    issue: id,
    at: new Date(NOW - minutesAgo * 60_000).toISOString(),
  },
});

test("a card's age runs from its last event; none without one", () => {
  expect(cardAgeSeconds(aged("a", 5), NOW)).toBe(300);
  expect(cardAgeSeconds(board.columns.intake[0]!, NOW)).toBeUndefined();
});

test("a lane counts its cards and reports the oldest wait", () => {
  expect(
    laneStats([aged("a", 5), aged("b", 90), board.columns.intake[0]!], NOW),
  ).toEqual({ count: 3, oldestSeconds: 5400 });
  expect(laneStats([], NOW)).toEqual({ count: 0, oldestSeconds: undefined });
});

test("the filter matches id, title, and labels", () => {
  const cards = [...board.columns.planning, ...board.columns.building];
  expect(filterCards(cards, "frontend").map((c) => c.id)).toEqual(["bd-2"]);
  expect(filterCards(cards, "TITLE OF bd-3").map((c) => c.id)).toEqual([
    "bd-3",
  ]);
  expect(filterCards(cards, "").length).toBe(3);
});

test("swimlanes group cards by their epic and put the rest last", () => {
  const withEpic = {
    ...board.columns,
    building: [aged("bd-101", 10), ...board.columns.building],
  };
  const lanes = swimlanes(withEpic, epics, ["planning", "building", "intake"]);
  expect(lanes.map((lane) => lane.epic)).toEqual(["bd-100", ""]);
  expect(lanes[0]).toMatchObject({ title: "Console epic", total: 1 });
  expect(lanes[1]?.total).toBe(4);
});
