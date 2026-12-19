"use client";

import {
  Box,
  Group,
  Paper,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { Card as BoardCard } from "opencode-factory/api";

import { attemptsVariant, notableRunResult } from "@/lib/factory/status";
import { Count } from "@/modules/ui/components/page-title";
import { Empty } from "@/modules/ui/components/query-boundary";
import {
  StatusBadge,
  VariantBadge,
} from "@/modules/ui/components/status-badge";

const COLUMN_MIN = 240;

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
  const lastResult = card.lastRun?.result;
  const showResult = notableRunResult(lastResult);
  const showMeta =
    pending || showResult || card.attempts > 0 || labels.length > 0;
  return (
    <Box component="li">
      <UnstyledButton
        component={Link}
        href={`/issues/${card.id}`}
        display="block"
        w="100%"
        maw="100%"
        ta="start"
        aria-label={`${card.id} ${card.title}`}
        style={{ minWidth: 0 }}
      >
        <Paper
          withBorder
          p="sm"
          radius="md"
          maw="100%"
          style={{ overflow: "hidden" }}
          bg={pending ? "var(--mantine-color-orange-light)" : undefined}
        >
          <Stack gap={6}>
            <Text
              ff="monospace"
              fz="sm"
              fw={600}
              c="blue"
              style={{ overflowWrap: "anywhere" }}
            >
              {card.id}
            </Text>
            <Text size="sm" lineClamp={3} style={{ overflowWrap: "anywhere" }}>
              {card.title}
            </Text>
            {eventText && (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {eventText}
              </Text>
            )}
            {showMeta && (
              <Group gap={4}>
                {pending && <StatusBadge status="pending" />}
                {showResult && <StatusBadge status={lastResult} />}
                {card.attempts > 0 && (
                  <VariantBadge variant={attemptsVariant(card.attempts)}>
                    {t("attempts", { count: card.attempts })}
                  </VariantBadge>
                )}
                {labels.map((label) => (
                  <VariantBadge key={label} variant="neutral">
                    {label}
                  </VariantBadge>
                ))}
              </Group>
            )}
          </Stack>
        </Paper>
      </UnstyledButton>
    </Box>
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
      bg="var(--antd-color-bg-layout)"
      miw={COLUMN_MIN}
      maw={280}
      w={COLUMN_MIN}
      style={{
        flex: "0 0 240px",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        height: "100%",
        overflow: "hidden",
        opacity: terminal ? 0.88 : 1,
      }}
      role="group"
      aria-label={phase(name)}
    >
      <Group justify="space-between" gap="xs" wrap="nowrap" mb="sm">
        <Title order={3} size="sm" fw={600}>
          {phase(name)}
        </Title>
        <Count value={cards.length} />
      </Group>
      {cards.length === 0 && emptyLabel ? (
        <Empty>{emptyLabel}</Empty>
      ) : (
        <Box flex={1} mih={0} style={{ overflowY: "auto", minHeight: 0 }}>
          <Stack
            component="ul"
            gap="xs"
            p={0}
            m={0}
            style={{ listStyle: "none" }}
          >
            {cards.map((card) => (
              <IssueCard key={card.id} card={card} />
            ))}
          </Stack>
        </Box>
      )}
    </Paper>
  );
}
