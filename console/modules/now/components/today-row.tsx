"use client";

import { Paper, SimpleGrid, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import { formatCost } from "@/lib/factory/format";

import type { Today } from "../lib/today";

/** Today's runs finished, pass rate, and cost. */
export function TodayRow({ today }: { today: Today }) {
  const t = useTranslations("Now");
  const cells = [
    { key: "finished", value: String(today.finished) },
    {
      key: "passRate",
      value:
        today.passRate === undefined
          ? "-"
          : `${Math.round(today.passRate * 100)}%`,
    },
    { key: "cost", value: formatCost(today.cost) },
  ];
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
      {cells.map((cell) => (
        <Paper key={cell.key} withBorder p="sm" radius="md">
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
            {cell.value}
          </Text>
        </Paper>
      ))}
    </SimpleGrid>
  );
}
