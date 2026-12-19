"use client";

import {
  Badge,
  Card,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Board, Card as BoardCard } from "opencode-factory/api";

import { PHASE_COLUMNS } from "@/lib/factory/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Count } from "@/modules/ui/components/page-title";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

const COLUMN_MIN = 200;

/** Cards whose id, title, or a label contains the text. */
export function filterCards(cards: BoardCard[], text: string): BoardCard[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return cards;
  return cards.filter((card) =>
    [card.id, card.title, ...card.labels].some((value) =>
      value.toLowerCase().includes(needle),
    ),
  );
}

export function IssueCard({ card }: { card: BoardCard }) {
  const t = useTranslations("Board");
  const pending = card.approvals.some(
    (approval) => approval.status === "pending",
  );
  const event = card.lastEvent;
  const eventText = event
    ? [event.outcome ?? event.station, event.reason].filter(Boolean).join(": ")
    : "";
  const labels = card.labels.filter((label) => !label.startsWith("factory:"));
  return (
    <Card
      padding="sm"
      withBorder
      shadow="xs"
      style={{
        borderColor: pending
          ? "color-mix(in srgb, var(--f-warn) 50%, var(--f-line))"
          : undefined,
      }}
    >
      <Stack gap={6}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <IdLink href={`/issues/${card.id}`}>{card.id}</IdLink>
          {card.lastRun && <StatusBadge status={card.lastRun.result} />}
        </Group>
        <Text size="sm" lineClamp={3} style={{ overflowWrap: "anywhere" }}>
          {card.title}
        </Text>
        {eventText && (
          <Text size="xs" c="dimmed" lineClamp={3}>
            {eventText}
          </Text>
        )}
        {(pending || card.attempts > 0 || labels.length > 0) && (
          <Group gap={4}>
            {pending && <StatusBadge status="pending" />}
            {card.attempts > 0 && (
              <Badge color="red">
                {t("attempts", { count: card.attempts })}
              </Badge>
            )}
            {labels.map((label) => (
              <Badge key={label} color="gray" variant="light">
                {label}
              </Badge>
            ))}
          </Group>
        )}
      </Stack>
    </Card>
  );
}

export function BoardColumn({
  name,
  cards,
  terminal,
  emptyLabel,
}: {
  name: string;
  cards: BoardCard[];
  terminal?: boolean;
  emptyLabel?: string;
}) {
  const phase = useTranslations("Status");
  return (
    <Paper
      p="sm"
      radius="md"
      bg="var(--f-sunk)"
      withBorder
      miw={COLUMN_MIN}
      style={{
        flex: "1 0 auto",
        opacity: terminal ? 0.85 : 1,
      }}
      role="group"
      aria-label={phase(name)}
    >
      <Stack gap="sm" mih={140}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Title order={3} size="sm" fw={650}>
            {phase(name)}
          </Title>
          <Count value={cards.length} />
        </Group>
        {cards.length === 0 && emptyLabel ? (
          <Empty>{emptyLabel}</Empty>
        ) : (
          cards.map((card) => <IssueCard key={card.id} card={card} />)
        )}
      </Stack>
    </Paper>
  );
}

/** Horizontally scrollable phase columns. */
export function BoardScroller({ children }: { children: React.ReactNode }) {
  return (
    <ScrollArea type="auto" offsetScrollbars pb={6}>
      <Group gap="sm" align="stretch" wrap="nowrap">
        {children}
      </Group>
    </ScrollArea>
  );
}

export function BoardPeekCard({ card }: { card: BoardCard }) {
  return (
    <Card padding="xs" withBorder shadow="xs" title={card.title}>
      <Stack gap={2}>
        <IdLink href={`/issues/${card.id}`}>{card.id}</IdLink>
        <Text size="xs" truncate>
          {card.title}
        </Text>
      </Stack>
    </Card>
  );
}

export function PhasePreviewColumn({
  name,
  cards,
  moreLabel,
}: {
  name: (typeof PHASE_COLUMNS)[number];
  cards: BoardCard[];
  moreLabel?: string;
}) {
  const phase = useTranslations("Status");
  const terminal = name === "done";
  return (
    <Paper
      p="sm"
      radius="md"
      bg="var(--f-sunk)"
      withBorder
      miw={COLUMN_MIN}
      style={{ flex: "1 0 auto", opacity: terminal ? 0.85 : 1 }}
      aria-label={phase(name)}
    >
      <Stack gap="xs">
        <Group justify="space-between" gap="xs">
          <Title order={3} size="sm" fw={650}>
            {phase(name)}
          </Title>
          <Count value={cards.length} />
        </Group>
        {cards.slice(0, 3).map((card) => (
          <BoardPeekCard key={card.id} card={card} />
        ))}
        {moreLabel && cards.length > 3 && (
          <Text size="xs" c="dimmed" px={4}>
            {moreLabel}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

export function PhasePreviewBoard({ board: data }: { board: Board }) {
  const t = useTranslations("Overview");
  return (
    <BoardScroller>
      {PHASE_COLUMNS.map((name) => {
        const cards = data.columns[name] ?? [];
        return (
          <PhasePreviewColumn
            key={name}
            name={name}
            cards={cards}
            moreLabel={
              cards.length > 3
                ? t("more", { count: cards.length - 3 })
                : undefined
            }
          />
        );
      })}
    </BoardScroller>
  );
}
