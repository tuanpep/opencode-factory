"use client";

import {
  Box,
  Group,
  Progress,
  Stack,
  Table,
  Text,
  Tooltip,
} from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";
import type { RunHealth } from "opencode-factory/api";
import { useEffect, useState } from "react";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { useStream } from "@/lib/factory/live";
import { useRunTrace } from "@/lib/factory/queries";
import { runHealthStatus } from "@/lib/factory/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusDot } from "@/modules/ui/components/status-dot";
import { PACE_COLOR, statusText, variantText } from "@/theme/status";

import { paceFill, type RunProgress } from "../lib/progress";
import { activitySeries, SPARK_MINUTES } from "../lib/series";
import { PhaseSteps } from "./in-progress";
import { Sparkline } from "./sparkline";

function timeOf(iso: string | undefined, locale: string): string | undefined {
  const at = new Date(iso ?? "");
  return Number.isFinite(at.getTime())
    ? at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : undefined;
}

function RunRow({
  run,
  progress,
  title,
}: {
  run: RunHealth;
  progress: RunProgress;
  title: string | undefined;
}) {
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
  const fill = paceFill(progress);
  const next = timeOf(activity?.retry?.next, locale);
  // A second line only when something is wrong or waiting.
  const note = activity?.permission
    ? t("tile.permission", { action: activity.permission.action })
    : run.stuck
      ? run.stuck
      : activity?.retry
        ? next
          ? t("tile.retryNext", { attempt: activity.retry.attempt, time: next })
          : t("tile.retry", { attempt: activity.retry.attempt })
        : undefined;

  return (
    <Table.Tr
      data-testid="running-row"
      data-status={status}
      data-pace={progress.pace}
    >
      <Table.Td data-label={t("running.issue")}>
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Group gap="xs" wrap="nowrap">
            <StatusDot status={status} />
            <IdLink href={`/runs/${run.id}`} title={run.id}>
              {run.issue}
            </IdLink>
          </Group>
          {title && (
            <Text
              size="sm"
              title={title}
              lineClamp={2}
              ml={16}
              style={{ overflowWrap: "anywhere" }}
            >
              {title}
            </Text>
          )}
          {note && (
            <Text
              size="xs"
              title={note}
              ml={16}
              c={statusText(status)}
              style={{ overflowWrap: "anywhere" }}
            >
              {note}
            </Text>
          )}
        </Stack>
      </Table.Td>
      <Table.Td data-label={t("running.phase")}>
        <PhaseSteps phase={progress.phase} step={progress.step} />
      </Table.Td>
      <Table.Td data-label={t("running.time")}>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" className="tnum" style={{ whiteSpace: "nowrap" }}>
            {progress.typicalSeconds
              ? t("progress.timeVsUsual", {
                  time: formatDuration(progress.elapsedSeconds),
                  usual: formatDuration(progress.typicalSeconds),
                })
              : t("progress.time", {
                  time: formatDuration(progress.elapsedSeconds),
                })}
          </Text>
          {fill !== undefined && (
            <Tooltip label={t(`progress.pace.${progress.pace}`)} withinPortal>
              <Progress
                value={fill}
                color={PACE_COLOR[progress.pace]}
                size="xs"
                w={40}
                aria-label={t(`progress.pace.${progress.pace}`)}
              />
            </Tooltip>
          )}
          {progress.pace === "slow" && (
            <Text size="xs" fw={600} c={variantText("danger")}>
              {t("progress.pace.slow")}
            </Text>
          )}
        </Group>
      </Table.Td>
      <Table.Td className="tnum" data-label={t("running.idle")}>
        <Text size="xs" span>
          {formatDuration(run.idleSeconds)}
        </Text>
      </Table.Td>
      <Table.Td className="tnum" data-label={t("running.cost")}>
        <Text size="xs" span>
          {formatCost(activity?.cost)}
        </Text>
      </Table.Td>
      <Table.Td data-label={t("running.activity")}>
        <Sparkline
          values={series}
          label={t("tile.spark", { count: total, minutes: SPARK_MINUTES })}
          width={64}
          height={16}
        />
      </Table.Td>
      <Table.Td data-label={t("running.tool")}>
        <Text size="xs" className="mono truncate" c="dimmed">
          {activity?.tool?.name ?? t("tile.noTool")}
        </Text>
      </Table.Td>
    </Table.Tr>
  );
}

/** Every active run in one table: where it is, how long against the usual, and what it did last. */
export function RunningTable({
  runs,
  progress,
  titles,
}: {
  runs: readonly RunHealth[];
  progress: readonly RunProgress[];
  titles: ReadonlyMap<string, string>;
}) {
  const t = useTranslations("Now");
  if (runs.length === 0) return <Empty flush>{t("running.empty")}</Empty>;
  const rows = progress.flatMap((item) => {
    const run = runs.find((candidate) => candidate.id === item.run);
    return run ? [{ run, item }] : [];
  });
  return (
    <Box className="responsive-table">
      <Table
        verticalSpacing={6}
        horizontalSpacing="sm"
        highlightOnHover
        fz="xs"
      >
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t("running.issue")}</Table.Th>
            <Table.Th>{t("running.phase")}</Table.Th>
            <Table.Th>{t("running.time")}</Table.Th>
            <Table.Th>{t("running.idle")}</Table.Th>
            <Table.Th>{t("running.cost")}</Table.Th>
            <Table.Th>{t("running.activity")}</Table.Th>
            <Table.Th>{t("running.tool")}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(({ run, item }) => (
            <RunRow
              key={run.id}
              run={run}
              progress={item}
              title={titles.get(run.issue)}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Box>
  );
}
