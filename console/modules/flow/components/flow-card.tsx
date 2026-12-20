"use client";

import { Box, Group, Paper, Stack, Text, UnstyledButton } from "@mantine/core";
import { IconLoader2 } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { Card } from "opencode-factory/api";

import { formatDuration } from "@/lib/factory/format";
import { attemptsVariant, notableRunResult } from "@/lib/factory/status";
import {
  StatusBadge,
  VariantBadge,
} from "@/modules/ui/components/status-badge";

import { cardAgeSeconds } from "../lib/lanes";

/** One issue: ID, title, how long it has been in its phase, attempts, and a pulse while an agent works on it. */
export function FlowCard({
  card,
  now,
  running,
}: {
  card: Card;
  now: number;
  running: boolean;
}) {
  const t = useTranslations("Flow");
  const pending = card.approvals.some(
    (approval) => approval.status === "pending",
  );
  const age = cardAgeSeconds(card, now);
  const labels = card.labels.filter((label) => !label.startsWith("factory:"));
  const lastResult = card.lastRun?.result;
  const showResult = notableRunResult(lastResult);
  return (
    <Box component="li" data-testid="flow-card" data-card={card.id}>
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
            <Group gap="xs" justify="space-between" wrap="nowrap">
              <Text
                className="mono"
                fz="sm"
                fw={600}
                c="blue"
                style={{ overflowWrap: "anywhere" }}
              >
                {card.id}
              </Text>
              {running && (
                <Group gap={4} wrap="nowrap" data-testid="running-pulse">
                  <IconLoader2
                    size={14}
                    className="status-pulse"
                    color="var(--mantine-color-blue-filled)"
                    aria-hidden
                  />
                  <Text size="xs" c="blue">
                    {t("running")}
                  </Text>
                </Group>
              )}
            </Group>
            <Text size="sm" lineClamp={3} style={{ overflowWrap: "anywhere" }}>
              {card.title}
            </Text>
            <Group gap={4}>
              {age !== undefined && (
                <Text
                  size="xs"
                  c="dimmed"
                  ff="tabular-nums"
                  data-testid="phase-age"
                >
                  {t("phaseAge", { time: formatDuration(age) })}
                </Text>
              )}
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
          </Stack>
        </Paper>
      </UnstyledButton>
    </Box>
  );
}
