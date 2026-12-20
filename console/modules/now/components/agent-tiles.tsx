"use client";

import { Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { RunHealth } from "opencode-factory/api";
import { useEffect, useState } from "react";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { useStream } from "@/lib/factory/live";
import { useRunTrace } from "@/lib/factory/queries";
import { runHealthStatus } from "@/lib/factory/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { useLocale } from "next-intl";

import { activitySeries, SPARK_MINUTES } from "../lib/series";
import { Sparkline } from "./sparkline";

function timeOf(iso: string | undefined, locale: string): string | undefined {
  const at = new Date(iso ?? "");
  return Number.isFinite(at.getTime())
    ? at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : undefined;
}

function Tile({ run }: { run: RunHealth }) {
  const t = useTranslations("Now");
  const locale = useLocale();
  const { events } = useStream();
  const trace = useRunTrace(run.id, true);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const status = runHealthStatus(run);
  const activity = run.activity;
  const series = activitySeries(run.id, trace.data?.spans, events, now);
  const total = series.reduce((sum, value) => sum + value, 0);
  const hot = status === "stuck" || status === "permission";
  const next = timeOf(activity?.retry?.next, locale);

  return (
    <Paper
      withBorder
      p="sm"
      radius="md"
      data-testid="agent-tile"
      data-status={status}
      style={
        hot
          ? { borderLeft: "3px solid var(--mantine-color-red-filled)" }
          : undefined
      }
    >
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap" justify="space-between">
          <Group gap="xs" wrap="wrap">
            <IdLink href={`/runs/${run.id}`} title={run.id}>
              {run.issue}
            </IdLink>
            <StatusBadge status={run.phase} />
          </Group>
          <StatusBadge status={status} />
        </Group>
        <Group gap="md" wrap="wrap">
          <Text size="xs" c="dimmed" ff="tabular-nums">
            {t("tile.elapsed", { time: formatDuration(run.elapsedSeconds) })}
          </Text>
          <Text size="xs" c="dimmed" ff="tabular-nums">
            {t("tile.idle", { time: formatDuration(run.idleSeconds) })}
          </Text>
          <Text size="xs" c="dimmed" ff="tabular-nums">
            {formatCost(activity?.cost)}
          </Text>
        </Group>
        <Sparkline
          values={series}
          label={t("tile.spark", { count: total, minutes: SPARK_MINUTES })}
        />
        {activity?.retry && (
          <Text size="xs" c="orange">
            {next
              ? t("tile.retryNext", {
                  attempt: activity.retry.attempt,
                  time: next,
                })
              : t("tile.retry", { attempt: activity.retry.attempt })}
          </Text>
        )}
        {activity?.permission && (
          <Text size="xs" c="red">
            {t("tile.permission", { action: activity.permission.action })}
          </Text>
        )}
        {run.stuck && !activity?.permission && (
          <Text size="xs" c="red" style={{ overflowWrap: "anywhere" }}>
            {run.stuck}
          </Text>
        )}
        <Text size="xs" c="dimmed" lineClamp={1} className="mono">
          {activity?.tool
            ? t("tile.lastTool", { tool: activity.tool.name })
            : t("tile.noTool")}
        </Text>
      </Stack>
    </Paper>
  );
}

/** One tile per active run. */
export function AgentTiles({ runs }: { runs: readonly RunHealth[] }) {
  const t = useTranslations("Now");
  if (runs.length === 0) return <Empty>{t("agents.empty")}</Empty>;
  return (
    <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="sm">
      {runs.map((run) => (
        <Tile key={run.id} run={run} />
      ))}
    </SimpleGrid>
  );
}
