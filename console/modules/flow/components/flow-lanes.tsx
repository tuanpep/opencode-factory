"use client";

import { Box, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Card, EpicSummary } from "opencode-factory/api";

import { formatDuration } from "@/lib/factory/format";
import { Count } from "@/modules/ui/components/page-title";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";

import { filterCards, laneStats, swimlanes, type Phase } from "../lib/lanes";
import { FlowCard } from "./flow-card";

const COLUMN_WIDTH = 240;

function Lane({
  phase,
  cards,
  now,
  running,
  filtering,
  showAge,
}: {
  phase: Phase;
  cards: readonly Card[];
  now: number;
  running: ReadonlySet<string>;
  filtering: boolean;
  showAge: boolean;
}) {
  const t = useTranslations("Flow");
  const status = useTranslations("Status");
  const stats = laneStats(cards, now);
  return (
    <Paper
      p="sm"
      radius="md"
      bg="var(--antd-color-bg-layout)"
      w={COLUMN_WIDTH}
      style={{ flex: `0 0 ${COLUMN_WIDTH}px` }}
      role="group"
      aria-label={status(phase)}
      data-lane={phase}
    >
      <Stack gap="xs">
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Title order={3} size="sm" fw={600}>
            {status(phase)}
          </Title>
          <Count value={stats.count} />
        </Group>
        {showAge && stats.oldestSeconds !== undefined && (
          <Text size="xs" c="dimmed" data-testid="oldest-age">
            {t("oldest", { time: formatDuration(stats.oldestSeconds) })}
          </Text>
        )}
        {cards.length === 0 ? (
          <Empty>{filtering ? t("emptyNoMatch") : t("emptyLane")}</Empty>
        ) : (
          <Stack
            component="ul"
            gap="xs"
            p={0}
            m={0}
            style={{ listStyle: "none" }}
          >
            {cards.map((card) => (
              <FlowCard
                key={card.id}
                card={card}
                now={now}
                running={running.has(card.id)}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

/** The pipeline: one lane per phase, left to right, or one swimlane per epic with the same lanes inside. */
export function FlowLanes({
  columns,
  phases,
  epics,
  text,
  groupByEpic,
  now,
  running,
}: {
  columns: Partial<Record<Phase, readonly Card[]>>;
  phases: readonly Phase[];
  epics: readonly EpicSummary[] | undefined;
  text: string;
  groupByEpic: boolean;
  now: number;
  running: ReadonlySet<string>;
}) {
  const t = useTranslations("Flow");
  const filtering = text.trim().length > 0;
  const filtered: Partial<Record<Phase, Card[]>> = {};
  for (const phase of phases)
    filtered[phase] = filterCards(columns[phase] ?? [], text);

  if (!groupByEpic) {
    return (
      <Box style={{ overflowX: "auto", paddingBottom: 6 }}>
        <Group gap="sm" align="flex-start" wrap="nowrap">
          {phases.map((phase) => (
            <Lane
              key={phase}
              phase={phase}
              cards={filtered[phase] ?? []}
              now={now}
              running={running}
              filtering={filtering}
              showAge
            />
          ))}
        </Group>
      </Box>
    );
  }

  const lanes = swimlanes(filtered, epics, phases);
  if (lanes.length === 0) return <Empty>{t("emptyNoMatch")}</Empty>;
  return (
    <Stack gap="lg">
      {lanes.map((lane) => (
        <Stack
          key={lane.epic || "none"}
          gap="xs"
          data-swimlane={lane.epic || "none"}
        >
          <Group gap="sm" wrap="wrap">
            {lane.epic ? (
              <IdLink href={`/epics/${lane.epic}`}>{lane.epic}</IdLink>
            ) : (
              <Text size="sm" fw={600}>
                {t("noEpic")}
              </Text>
            )}
            {lane.title && <Text size="sm">{lane.title}</Text>}
            <Count value={lane.total} />
          </Group>
          <Box style={{ overflowX: "auto", paddingBottom: 6 }}>
            <Group gap="sm" align="flex-start" wrap="nowrap">
              {phases.map((phase) => (
                <Lane
                  key={phase}
                  phase={phase}
                  cards={lane.columns[phase] ?? []}
                  now={now}
                  running={running}
                  filtering={filtering}
                  showAge={false}
                />
              ))}
            </Group>
          </Box>
        </Stack>
      ))}
    </Stack>
  );
}
