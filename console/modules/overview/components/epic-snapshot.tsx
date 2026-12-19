"use client";

import { Group, Progress, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { EpicSummary } from "opencode-factory/api";

import { epicStatus } from "@/lib/factory/epic";
import { IdLink } from "@/modules/ui/components/id-link";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

function rank(summary: EpicSummary): number {
  if (summary.stopped) return 3;
  if (summary.held > 0) return 2;
  if (summary.running) return 1;
  return 0;
}

export function EpicSnapshot({ epics }: { epics: EpicSummary[] }) {
  const t = useTranslations("Overview");
  const epicsT = useTranslations("Epics");
  if (epics.length === 0) return <Empty>{epicsT("none")}</Empty>;

  const ranked = [...epics].sort((a, b) => rank(b) - rank(a));
  const visible = ranked.slice(0, 5);

  return (
    <ListPanel>
      {visible.map((summary, index) => {
        const total = Math.max(summary.planned, summary.started, 1);
        const landed = Math.round((summary.merged / total) * 100);
        return (
          <ListRow
            key={summary.state.epic}
            divider={index > 0}
            hot={summary.stopped || summary.held > 0}
          >
            <Stack gap={6}>
              <Group justify="space-between" gap="xs" wrap="wrap">
                <Group gap="xs" wrap="wrap" style={{ minWidth: 0 }}>
                  <IdLink href={`/epics/${summary.state.epic}`}>
                    {summary.state.epic}
                  </IdLink>
                  <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                    {summary.state.title}
                  </Text>
                </Group>
                <StatusBadge status={epicStatus(summary)} />
              </Group>
              <Progress
                value={landed}
                size="sm"
                color="green"
                aria-label={epicsT("landed", {
                  merged: summary.merged,
                  total,
                })}
              />
              <Group gap="xs">
                <Text size="xs" c="dimmed">
                  {epicsT("landed", { merged: summary.merged, total })}
                </Text>
                {summary.held > 0 ? (
                  <Text size="xs" c="orange">
                    {t("heldCount", { count: summary.held })}
                  </Text>
                ) : null}
              </Group>
            </Stack>
          </ListRow>
        );
      })}
    </ListPanel>
  );
}
