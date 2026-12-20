"use client";

import { Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import { formatCost, formatDuration } from "@/lib/factory/format";

import type { Today } from "../lib/today";
import { SPARK_DAYS } from "../lib/today";
import { Sparkline } from "./sparkline";

/** Today's runs finished, pass rate, and cost with their 7-day trend, and the median wait for a person. */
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
    <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
      {cells.map((cell) => (
        <Paper key={cell.key} withBorder p="sm" radius="md">
          <Group justify="space-between" wrap="nowrap" align="flex-end">
            <Stack gap={0}>
              <Text size="xs" c="dimmed">
                {t(`today.${cell.key}`)}
              </Text>
              <Text
                size="xl"
                fw={600}
                ff="tabular-nums"
                data-today={cell.key}
                component="div"
              >
                {cell.text}
              </Text>
            </Stack>
            <Sparkline
              values={cell.series}
              label={t("today.trend", { days: SPARK_DAYS })}
              width={84}
            />
          </Group>
        </Paper>
      ))}
      <Paper withBorder p="sm" radius="md">
        <Text size="xs" c="dimmed">
          {t("today.wait")}
        </Text>
        <Text
          size="xl"
          fw={600}
          ff="tabular-nums"
          data-today="wait"
          component="div"
        >
          {today.waitP50 === null ? "-" : formatDuration(today.waitP50)}
        </Text>
      </Paper>
    </SimpleGrid>
  );
}
