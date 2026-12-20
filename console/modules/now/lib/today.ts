import type { StatsResponse } from "opencode-factory/api";

type Group = StatsResponse["groups"][number];

export interface TodayCell {
  /** Today's value, or undefined when nothing finished today. */
  value: number | undefined;
  /** The last seven UTC days, oldest first, today last. Days with no runs are zero. */
  series: number[];
}

export interface Today {
  finished: TodayCell;
  /** Passed runs of the runs that reported or failed; transient and interrupted runs do not count. 0 to 1. */
  passRate: TodayCell;
  cost: TodayCell;
  /** Median seconds an approval waited for a person, over the whole range. Stats has no per-day figure. */
  waitP50: number | null;
}

const DAY_MS = 86_400_000;
export const SPARK_DAYS = 7;

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const rate = (group: Group | undefined): number | undefined => {
  if (!group) return undefined;
  const { passed, failed, noOutcome } = group.runs;
  const counted = passed + failed + noOutcome;
  return counted > 0 ? passed / counted : undefined;
};

/** Today and the 7-day trend from `GET /stats?by=day`. */
export function todayFromStats(stats: StatsResponse, now: number): Today {
  const byDay = new Map(stats.groups.map((group) => [group.key, group]));
  const days = Array.from({ length: SPARK_DAYS }, (_, index) =>
    byDay.get(dayKey(now - (SPARK_DAYS - 1 - index) * DAY_MS)),
  );
  const today = days[SPARK_DAYS - 1];
  const cell = (pick: (group: Group) => number | undefined): TodayCell => {
    const value = today ? pick(today) : undefined;
    return {
      value,
      series: days.map((group) => (group ? (pick(group) ?? 0) : 0)),
    };
  };
  return {
    finished: cell((group) => group.runs.total),
    passRate: {
      value: rate(today),
      series: days.map((group) => rate(group) ?? 0),
    },
    cost: cell((group) => group.cost),
    waitP50: stats.humanWait.p50,
  };
}
