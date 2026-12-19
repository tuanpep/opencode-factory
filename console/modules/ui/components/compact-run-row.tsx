"use client";

import { Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { RunHealth } from "opencode-factory/api";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { activityStatus, toolStatusKey } from "@/lib/factory/run-activity";
import { IdLink } from "@/modules/ui/components/id-link";
import { StatusBadge } from "@/modules/ui/components/status-badge";

function activitySnippet(
  run: RunHealth,
  toolStatus: (status: string) => string,
): string | undefined {
  const activity = run.activity;
  if (!activity) return undefined;
  if (activity.tool) {
    return `${activity.tool.name} (${toolStatus(activity.tool.status)})`;
  }
  if (activity.text) return activity.text;
  return undefined;
}

/** Compact queue row for an active run on the overview hub. */
export function CompactRunRow({
  run,
  idleText,
}: {
  run: RunHealth;
  idleText?: string;
}) {
  const t = useTranslations("Runs");
  const snippet = activitySnippet(run, (status) => {
    const key = toolStatusKey(status);
    return t.has(key) ? t(key) : status;
  });
  const elapsed =
    run.elapsedSeconds != null ? formatDuration(run.elapsedSeconds) : undefined;

  return (
    <Stack gap={6}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Group
          gap="xs"
          wrap="wrap"
          align="center"
          style={{ flex: "1 1 12rem", minWidth: 0 }}
        >
          <IdLink href={`/issues/${run.issue}`}>{run.issue}</IdLink>
          <StatusBadge status={run.phase} />
          <StatusBadge status={activityStatus(run)} />
          <IdLink href={`/runs/${run.id}`} title={run.id}>
            {run.id}
          </IdLink>
        </Group>
        <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }}>
          {elapsed ? (
            <Text size="sm" c="dimmed" ff="tabular-nums">
              {elapsed}
            </Text>
          ) : null}
          {idleText ? (
            <Text size="sm" c="dimmed" ff="tabular-nums">
              {idleText}
            </Text>
          ) : null}
          {run.activity?.cost !== undefined ? (
            <Text size="sm" c="dimmed" ff="tabular-nums">
              {formatCost(run.activity.cost)}
            </Text>
          ) : null}
        </Group>
      </Group>
      {run.stuck ? (
        <Text size="xs" c="orange" style={{ overflowWrap: "anywhere" }}>
          {run.stuck}
        </Text>
      ) : snippet ? (
        <Text size="xs" c="dimmed" lineClamp={2}>
          {t("lastTool")}: {snippet}
        </Text>
      ) : null}
    </Stack>
  );
}
