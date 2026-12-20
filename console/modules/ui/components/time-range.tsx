"use client";

import { SegmentedControl } from "@mantine/core";
import { useTranslations } from "next-intl";
import { parseAsStringLiteral, useQueryState } from "nuqs";

export const STATS_RANGES = ["24h", "7d", "30d"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const statsRangeParser =
  parseAsStringLiteral(STATS_RANGES).withDefault("7d");

/** The range shared by every panel, kept in the URL as `?range=`. */
export function useStatsRange() {
  return useQueryState("range", statsRangeParser);
}

/** The shared time range picker: 24 hours, 7 days, or 30 days. */
export function TimeRange({
  value,
  onChange,
}: {
  value: StatsRange;
  onChange: (value: StatsRange) => void;
}) {
  const t = useTranslations("Common");
  return (
    <SegmentedControl
      aria-label={t("timeRange")}
      value={value}
      onChange={(next) => onChange(next as StatsRange)}
      data={STATS_RANGES.map((range) => ({
        value: range,
        label: t(`range_${range}`),
      }))}
    />
  );
}

/** The picker wired to the URL. */
export function UrlTimeRange() {
  const [range, setRange] = useStatsRange();
  return <TimeRange value={range} onChange={(next) => void setRange(next)} />;
}
