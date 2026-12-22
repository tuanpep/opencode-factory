"use client";

import { Box, Group, Text } from "@mantine/core";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Card } from "opencode-factory/api";

import { DecideButtons } from "@/modules/approvals/components/decide-buttons";
import { useLimits } from "@/lib/factory/queries";
import { formatDuration } from "@/lib/factory/format";
import { attemptsVariant, notableRunResult } from "@/lib/factory/status";
import {
  StatusBadge,
  VariantBadge,
} from "@/modules/ui/components/status-badge";
import { StatusDot } from "@/modules/ui/components/status-dot";

import { cardAgeSeconds } from "../lib/lanes";

/** One issue. Row one: running dot, ID, chips only when notable, age. Row two: the title, two lines at most. */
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
  const limits = useLimits();
  const { phase } = card;
  const phaseLimit =
    phase === "triage" ||
    phase === "planning" ||
    phase === "building" ||
    phase === "review"
      ? limits?.phaseLimits?.[phase]?.maxAttempts
      : undefined;
  const maxAttempts = phaseLimit ?? limits?.maxAttempts;
  const pendingApproval = card.approvals.find(
    (approval) => approval.status === "pending",
  );
  const pending = pendingApproval !== undefined;
  const age = cardAgeSeconds(card, now);
  const lastResult = card.lastRun?.result;
  const showResult = notableRunResult(lastResult);
  return (
    <Box component="li" data-testid="flow-card" data-card={card.id}>
      <Box
        component={Link}
        href={`/issues/${card.id}`}
        className="panel row-link"
        aria-label={`${card.id} ${card.title}`}
        px="sm"
        py={6}
        style={{ minWidth: 0 }}
      >
        <Group gap={6} wrap="wrap" align="center">
          {running && (
            <span data-testid="running-pulse" title={t("running")}>
              <StatusDot status="running" />
            </span>
          )}
          <Text
            className="mono"
            fz="xs"
            fw={600}
            c="var(--mantine-color-anchor)"
            style={{ whiteSpace: "nowrap" }}
          >
            {card.id}
          </Text>
          {pending && <StatusBadge status="pending" />}
          {showResult && <StatusBadge status={lastResult} />}
          {card.attempts > 0 && (
            <VariantBadge variant={attemptsVariant(card.attempts)}>
              {maxAttempts !== undefined
                ? t("attemptsOf", {
                    count: card.attempts,
                    max: maxAttempts,
                  })
                : t("attempts", { count: card.attempts })}
            </VariantBadge>
          )}
          {age !== undefined && (
            <Text
              size="xs"
              c="dimmed"
              className="tnum"
              ml="auto"
              title={t("phaseAge", { time: formatDuration(age) })}
              style={{ whiteSpace: "nowrap" }}
              data-testid="phase-age"
            >
              {formatDuration(age)}
            </Text>
          )}
        </Group>
        <Text
          size="sm"
          lineClamp={2}
          title={card.title}
          style={{ overflowWrap: "anywhere" }}
        >
          {card.title}
        </Text>
      </Box>
      {pendingApproval && (
        <Box px="sm" py={4}>
          <DecideButtons approval={pendingApproval} runActive={running} />
        </Box>
      )}
    </Box>
  );
}
