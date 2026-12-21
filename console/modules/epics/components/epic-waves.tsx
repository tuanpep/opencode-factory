"use client";

import {
  Badge,
  Box,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";
import type { EpicView } from "opencode-factory/api";

import {
  groupByWave,
  holdRetryAt,
  mergeQueue,
  rowStatus,
  type EpicRow,
} from "@/lib/factory/epic";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import { StatusBadge } from "@/modules/ui/components/status-badge";

function Node({ row, fixing }: { row: EpicRow; fixing: string | undefined }) {
  const t = useTranslations("Epics");
  const locale = useLocale();
  const child = row.child;
  const retryAt = child ? holdRetryAt(child) : undefined;
  const claims = child?.claims ?? [];
  const status = rowStatus(row);
  const node = (
    <Paper
      withBorder
      p="xs"
      radius="md"
      data-testid="wave-node"
      data-child={row.id}
      data-status={status}
      tabIndex={claims.length ? 0 : undefined}
      style={
        child?.hold
          ? { borderLeft: "3px solid var(--mantine-color-orange-filled)" }
          : undefined
      }
    >
      <Stack gap={4}>
        <Group gap="xs" wrap="wrap" justify="space-between">
          <IdLink href={`/issues/${row.id}`}>{row.id}</IdLink>
          <StatusBadge status={status} />
        </Group>
        <Text
          size="xs"
          lineClamp={2}
          title={row.title}
          style={{ overflowWrap: "anywhere" }}
        >
          {row.title}
        </Text>
        <Group gap="xs" wrap="wrap">
          {row.phase && <StatusBadge status={row.phase} />}
          {child && child.mergeAttempts > 0 && (
            <Badge variant="light" color="gray" size="sm">
              {t("mergeAttempts", { count: child.mergeAttempts })}
            </Badge>
          )}
          {child?.exclusive && (
            <Badge variant="light" color="orange" size="sm">
              {t("exclusive")}
            </Badge>
          )}
          {fixing && (
            <Badge
              variant="light"
              color="blue"
              size="sm"
              data-testid="ship-fix"
            >
              {t("shipFix", { round: fixing })}
            </Badge>
          )}
        </Group>
        {child?.hold && (
          <Stack gap={2} data-testid="hold">
            <Text size="xs" fw={600} c="orange">
              {child.holdKind
                ? t(`holdKind_${child.holdKind}`)
                : t("holdKind_unknown")}
              {child.heldAt && (
                <>
                  {" "}
                  <RelativeTime iso={child.heldAt} span size="xs" fw={400} />
                </>
              )}
            </Text>
            {/* Hold text comes from guards and tools: untrusted, shown as text. */}
            <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {child.hold}
            </Text>
            {child.holdRetry && (
              <Text size="xs" c="dimmed" data-testid="hold-retry">
                {retryAt
                  ? t("retryAt", {
                      time: new Date(retryAt).toLocaleTimeString(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                    })
                  : t("retryUsedUp")}
              </Text>
            )}
          </Stack>
        )}
        {row.deps.length > 0 && (
          <Text size="xs" c="dimmed">
            {t("after", { deps: row.deps.join(", ") })}
          </Text>
        )}
      </Stack>
    </Paper>
  );
  return claims.length ? (
    <Tooltip multiline w={260} label={`${t("claims")}: ${claims.join(", ")}`}>
      {node}
    </Tooltip>
  ) : (
    node
  );
}

/** Waves as columns and children as nodes, then the merge order and the integration branch. */
export function EpicWaves({ view }: { view: EpicView }) {
  const t = useTranslations("Epics");
  const groups = groupByWave(view.rows);
  const queue = mergeQueue(view.rows);
  const fix = view.state?.shipFix;
  if (groups.length === 0) return <Empty>{t("noChildren")}</Empty>;
  return (
    <Stack gap="md">
      <ScrollArea type="auto" offsetScrollbars>
        <Group gap="md" align="flex-start" wrap="nowrap">
          {groups.map(({ wave, rows }) => (
            <Stack
              key={String(wave)}
              gap="xs"
              w={240}
              style={{ flexShrink: 0 }}
              data-wave={wave ?? "none"}
              role="group"
              aria-label={
                wave === undefined ? t("noWave") : t("wave", { wave })
              }
            >
              <Text size="xs" tt="uppercase" fw={600} c="dimmed" lts="0.06em">
                {wave === undefined ? t("noWave") : t("wave", { wave })}
              </Text>
              {rows.map((row) => (
                <Node
                  key={row.id}
                  row={row}
                  fixing={
                    fix && fix.issue === row.id ? String(fix.round) : undefined
                  }
                />
              ))}
            </Stack>
          ))}
        </Group>
      </ScrollArea>
      <Group gap="md" wrap="wrap" data-testid="merge-queue">
        <Text size="xs" c="dimmed" fw={600}>
          {t("mergeQueue")}
        </Text>
        {queue.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("mergeQueueEmpty")}
          </Text>
        ) : (
          <Group
            gap={6}
            wrap="wrap"
            component="ol"
            m={0}
            p={0}
            style={{ listStyle: "none" }}
          >
            {queue.map((row, index) => (
              <Box component="li" key={row.id}>
                <Group gap={4} wrap="nowrap">
                  <Text size="xs" c="dimmed">
                    {index + 1}.
                  </Text>
                  <IdLink href={`/issues/${row.id}`}>{row.id}</IdLink>
                </Group>
              </Box>
            ))}
          </Group>
        )}
        {view.state?.integration && (
          <Text size="xs" c="dimmed">
            {t("integration", {
              mode: view.state.integration,
              branch: view.state.branch,
            })}
          </Text>
        )}
      </Group>
    </Stack>
  );
}
