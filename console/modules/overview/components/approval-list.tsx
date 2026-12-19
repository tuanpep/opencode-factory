"use client";

import { Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Approval } from "opencode-factory/api";

import type { HeldChild } from "@/lib/factory/summary";
import { ApprovalLine } from "@/modules/ui/components/approval-line";
import { IdLink } from "@/modules/ui/components/id-link";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

export function WaitingList({
  approvals,
  held,
}: {
  approvals: Approval[];
  held: HeldChild[];
}) {
  const t = useTranslations("Overview");
  if (approvals.length === 0 && held.length === 0)
    return <Empty>{t("nothingWaiting")}</Empty>;

  const rows = [
    ...approvals.map((approval) => ({
      kind: "approval" as const,
      key: approval.id,
      approval,
    })),
    ...held.map((item) => ({
      kind: "held" as const,
      key: `${item.epic}/${item.child.issue}`,
      ...item,
    })),
  ];

  return (
    <>
      <ListPanel>
        {rows.map((row, index) => (
          <ListRow key={row.key} divider={index > 0}>
            {row.kind === "approval" ? (
              <ApprovalLine approval={row.approval} />
            ) : (
              <Group
                justify="space-between"
                align="flex-start"
                wrap="wrap"
                gap="md"
              >
                <Stack gap={4} style={{ flex: "1 1 300px", minWidth: 0 }}>
                  <Group gap="xs" wrap="wrap">
                    <IdLink href={`/issues/${row.child.issue}`}>
                      {row.child.issue}
                    </IdLink>
                    <Text span size="sm">
                      {row.child.title}
                    </Text>
                    <StatusBadge status="held" />
                  </Group>
                  {row.child.hold && (
                    <Text
                      size="sm"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {row.child.hold}
                    </Text>
                  )}
                </Stack>
                <IdLink href={`/epics/${row.epic}`}>{row.epic}</IdLink>
              </Group>
            )}
          </ListRow>
        ))}
      </ListPanel>
    </>
  );
}
