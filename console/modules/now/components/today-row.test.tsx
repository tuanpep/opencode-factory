import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { statsByDay, statsEmpty } from "@/test-utils/fixtures";
import { render } from "@/test-utils/render";

import { todayFromStats } from "../lib/today";
import { TodayRow } from "./today-row";

afterEach(cleanup);

const NOW = Date.parse("2026-12-19T15:00:00Z");

test("builds today's numbers and a seven day series from the stats", () => {
  const today = todayFromStats(statsByDay, NOW);
  expect(today.finished).toEqual({
    value: 10,
    series: [0, 0, 0, 0, 10, 10, 10],
  });
  expect(today.cost.value).toBe(1.5);
  expect(today.cost.series).toEqual([0, 0, 0, 0, 1, 0.5, 1.5]);
  // 6 passed of 6 + 2 + 1 counted runs.
  expect(today.passRate.value).toBeCloseTo(6 / 9);
  expect(today.waitP50).toBe(600);
});

test("a day without runs is zero, and today may be empty", () => {
  const today = todayFromStats(statsEmpty, NOW);
  expect(today.finished.value).toBeUndefined();
  expect(today.finished.series).toEqual([0, 0, 0, 0, 0, 0, 0]);
  expect(today.passRate.value).toBeUndefined();
  expect(today.waitP50).toBeNull();
});

test("renders the row with sparklines from a stats fixture", () => {
  render(<TodayRow today={todayFromStats(statsByDay, NOW)} />);
  expect(document.querySelector('[data-today="finished"]')).toHaveTextContent(
    "10",
  );
  expect(document.querySelector('[data-today="passRate"]')).toHaveTextContent(
    "67%",
  );
  expect(document.querySelector('[data-today="cost"]')).toHaveTextContent(
    "$1.50",
  );
  expect(document.querySelector('[data-today="wait"]')).toHaveTextContent(
    "10m 0s",
  );
  const trends = screen.getAllByTestId("sparkline");
  expect(trends).toHaveLength(3);
  expect(
    within(trends[0] as unknown as HTMLElement).getByTitle("Last 7 days"),
  ).toBeInTheDocument();
});

test("shows dashes and zeros for an empty day", () => {
  render(<TodayRow today={todayFromStats(statsEmpty, NOW)} />);
  expect(document.querySelector('[data-today="finished"]')).toHaveTextContent(
    "0",
  );
  expect(document.querySelector('[data-today="passRate"]')).toHaveTextContent(
    "-",
  );
  expect(document.querySelector('[data-today="wait"]')).toHaveTextContent("-");
});
