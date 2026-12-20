"use client";

import { Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import { formatCost, formatDuration } from "@/lib/factory/format";

import type { Today } from "../lib/today";
import { SPARK_DAYS } from "../lib/today";
import { Sparkline } from "./sparkline";

/** Segments of the status bar: today's runs finished, pass rate, and cost with their 7-day trend, and the median wait for a person. */
export function TodayRow({ today }: { today: Today }) {
  const t = useTranslations("Now");
  const cells = [
    {
      key: "finished",
      text:
        today.finished.value === undefined ? "0" : String(today.finished.value),
      series: today.finished.series,
    },
    {
      key: "passRate",
      text:
        today.passRate.value === undefined
          ? "-"
          : `${Math.round(today.passRate.value * 100)}%`,
      series: today.passRate.series,
    },
    {
      key: "cost",
      text: formatCost(today.cost.value ?? 0),
      series: today.cost.series,
    },
  ];
  return (
    <>
      {cells.map((cell) => (
        <div key={cell.key} className="status-seg">
          <Text size="xs" c="dimmed">
            {t(`today.${cell.key}`)}
          </Text>
          <Text fw={600} className="tnum" data-today={cell.key}>
            {cell.text}
          </Text>
          <Sparkline
            values={cell.series}
            label={t("today.trend", { days: SPARK_DAYS })}
            width={44}
            height={16}
          />
        </div>
      ))}
      <div className="status-seg">
        <Text size="xs" c="dimmed">
          {t("today.wait")}
        </Text>
        <Text fw={600} className="tnum" data-today="wait">
          {today.waitP50 === null ? "-" : formatDuration(today.waitP50)}
        </Text>
      </div>
    </>
  );
}
