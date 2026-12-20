"use client";

import { Box, Group, Stack, Text, Title } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Card, EpicSummary } from "opencode-factory/api";

import { formatDuration } from "@/lib/factory/format";
import { Count } from "@/modules/ui/components/page-title";
import { variantText } from "@/theme/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";

import { filterCards, laneStats, swimlanes, type Phase } from "../lib/lanes";
import { FlowCard } from "./flow-card";

/** A lane's minimum width. */
const COLUMN_WIDTH = 232;

function Lane({
  phase,
  cards,
  now,
  running,
  filtering,
  showAge,
  oldest = false,
  fill = false,
}: {
  phase: Phase;
  cards: readonly Card[];
  now: number;
  running: ReadonlySet<string>;
  filtering: boolean;
  showAge: boolean;
  /** This lane holds the longest-waiting card of the whole board. */
  oldest?: boolean;
  /** Fill the board's height and scroll the cards inside the lane. */
  fill?: boolean;
}) {
  const t = useTranslations("Flow");
  const status = useTranslations("Status");
  const stats = laneStats(cards, now);
  return (
    <Box
      p="xs"
      miw={COLUMN_WIDTH}
      bg="var(--antd-color-bg-inset)"
      style={{
        // Lanes share the full width on large screens and scroll sideways below the minimum.
        flex: `1 1 ${COLUMN_WIDTH}px`,
        borderRadius: "var(--mantine-radius-md)",
        ...(fill && {
          display: "flex",
          flexDirection: "column",
          maxHeight: "100%",
          minHeight: 0,
        }),
      }}
      role="group"
      aria-label={status(phase)}
      data-lane={phase}
    >
      <Stack gap="xs" {...(fill && { flex: 1, mih: 0 })}>
        <Group gap={6} wrap="nowrap" px={4} style={{ flexShrink: 0 }}>
          <Title order={3} size="xs" fw={600}>
            {status(phase)}
          </Title>
          <Count value={stats.count} />
          {showAge && stats.oldestSeconds !== undefined && (
            <Text
              size="xs"
              ml="auto"
              c={oldest ? variantText("warning") : "dimmed"}
              fw={oldest ? 600 : undefined}
              data-testid="oldest-age"
              data-oldest={oldest || undefined}
            >
              {t("oldest", { time: formatDuration(stats.oldestSeconds) })}
            </Text>
          )}
        </Group>
        {cards.length === 0 ? (
          <Empty flush>{filtering ? t("emptyNoMatch") : t("emptyLane")}</Empty>
        ) : (
          <Stack
            component="ul"
            gap="xs"
            p={0}
            m={0}
            style={{
              listStyle: "none",
              ...(fill && {
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                overscrollBehavior: "contain",
              }),
            }}
            tabIndex={fill ? 0 : undefined}
            aria-label={fill ? status(phase) : undefined}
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
    </Box>
  );
}

/** The phase whose longest-waiting card is the oldest on the board, if any card has an age. */
function oldestLane(
  phases: readonly Phase[],
  columns: Partial<Record<Phase, Card[]>>,
  now: number,
): Phase | undefined {
  let best: { phase: Phase; seconds: number } | undefined;
  for (const phase of phases) {
    const seconds = laneStats(columns[phase] ?? [], now).oldestSeconds;
    if (seconds !== undefined && (!best || seconds > best.seconds))
      best = { phase, seconds };
  }
  return best?.phase;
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

  const oldestPhase = oldestLane(phases, filtered, now);

  if (!groupByEpic) {
    return (
      <Box
        flex={1}
        mih={0}
        style={{ overflowX: "auto", overflowY: "hidden", paddingBottom: 6 }}
      >
        <Group gap="sm" align="flex-start" wrap="nowrap" h="100%">
          {phases.map((phase) => (
            <Lane
              key={phase}
              fill
              phase={phase}
              cards={filtered[phase] ?? []}
              now={now}
              running={running}
              filtering={filtering}
              showAge
              oldest={phase === oldestPhase}
            />
          ))}
        </Group>
      </Box>
    );
  }

  const lanes = swimlanes(filtered, epics, phases);
  if (lanes.length === 0) return <Empty>{t("emptyNoMatch")}</Empty>;
  return (
    <Stack gap="md">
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
