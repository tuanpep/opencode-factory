import { createLoader, parseAsString, parseAsStringLiteral } from "nuqs/server";

export const RUN_VIEWS = ["timeline", "table"] as const;
export const RUN_RANGES = ["1h", "24h", "7d"] as const;
export const RUN_GROUPS = ["slot", "epic"] as const;

export type RunView = (typeof RUN_VIEWS)[number];
export type RunRange = (typeof RUN_RANGES)[number];
export type RunGroup = (typeof RUN_GROUPS)[number];

export const RANGE_MS: Record<RunRange, number> = {
  "1h": 3_600_000,
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
};

export const runsSearchParams = {
  issue: parseAsString.withDefault(""),
  view: parseAsStringLiteral(RUN_VIEWS).withDefault("timeline"),
  range: parseAsStringLiteral(RUN_RANGES).withDefault("24h"),
  group: parseAsStringLiteral(RUN_GROUPS).withDefault("slot"),
  phase: parseAsString.withDefault(""),
  result: parseAsString.withDefault(""),
  epic: parseAsString.withDefault(""),
};

export const loadRunsSearchParams = createLoader(runsSearchParams);
