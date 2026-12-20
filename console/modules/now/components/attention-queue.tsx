"use client";

import { Box, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type {
  BoardResponse,
  EpicSummary,
  RunHealth,
} from "opencode-factory/api";

import type { AttentionItem, AttentionKind } from "@/lib/factory/attention";
import { IdLink } from "@/modules/ui/components/id-link";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { Empty } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import type { FactoryStatus } from "@/lib/factory/status";

import { describeAttention } from "../lib/attention-text";

const KIND_STATUS: Record<AttentionKind, FactoryStatus> = {
  permission: "permission",
  stuck: "stuck",
  "epic-stopped": "stuck",
  approval: "awaiting",
  "hold-failure": "held",
  "hold-approval": "held",
  ship: "failed",
  "hold-retry": "held-retrying",
};

/** The ranked queue. Each row: shape, ID, one-line reason, age, link. The last cell is reserved for approve and reject (phase 2). */
export function AttentionQueue({
  items,
  runs,
  approvals,
  epics,
}: {
  items: readonly AttentionItem[];
  runs: readonly RunHealth[];
  approvals: BoardResponse["approvals"];
  epics: readonly EpicSummary[];
}) {
  const t = useTranslations("Now");
  if (items.length === 0) return <Empty>{t("attention.empty")}</Empty>;
  return (
    <ListPanel>
      {items.map((item, index) => {
        const text = describeAttention(item, { runs, approvals, epics });
        const id = item.issue ?? item.epic ?? "";
        const target = item.issue ? `/issues/${item.issue}` : item.href;
        return (
          <ListRow key={item.id} divider={index > 0}>
            <Group
              gap="md"
              wrap="nowrap"
              align="center"
              data-attention={item.kind}
            >
              <StatusBadge status={KIND_STATUS[item.kind]} iconOnly />
              <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                <Group gap="xs" wrap="wrap">
                  {id && <IdLink href={target}>{id}</IdLink>}
                  <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                    {t(`attention.${text.key}`, text.values)}
                  </Text>
                </Group>
                <Group gap="sm">
                  {item.since && (
                    <Text size="xs" c="dimmed">
                      {t("attention.waiting")}{" "}
                      <RelativeTime iso={item.since} span size="xs" />
                    </Text>
                  )}
                  <Text
                    component={Link}
                    href={item.href}
                    size="xs"
                    c="var(--mantine-color-anchor)"
                  >
                    {t("attention.open")}
                  </Text>
                </Group>
              </Stack>
              <Box data-slot="attention-actions" aria-hidden miw={0} />
            </Group>
          </ListRow>
        );
      })}
    </ListPanel>
  );
}
