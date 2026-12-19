"use client";

import { Card, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Approval } from "opencode-factory/api";

import { formatTime } from "@/lib/factory/format";
import type { HeldChild } from "@/lib/factory/summary";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { ReadOnlyNote } from "@/modules/ui/components/read-only-note";
import { StatusBadge } from "@/modules/ui/components/status-badge";

export function ApprovalLine({ approval }: { approval: Approval }) {
  const { report } = approval;
  return (
    <Card withBorder shadow="xs" padding="sm" component="li">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Stack gap={4} maw="100%" style={{ flex: "1 1 300px", minWidth: 0 }}>
          <Group gap="xs" wrap="wrap">
            <IdLink href={`/issues/${report.issue}`}>{report.issue}</IdLink>
            <StatusBadge status={report.phase} />
            <Text span c="dimmed" aria-hidden>
              →
            </Text>
            <Text span fw={600}>
              {report.to ?? report.outcome}
            </Text>
            <StatusBadge status={approval.status} />
          </Group>
          {report.reason && (
            <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {report.reason}
            </Text>
          )}
        </Stack>
        <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>
          {formatTime(approval.requestedAt)}
        </Text>
      </Group>
    </Card>
  );
}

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
  return (
    <>
      <Stack gap="sm" component="ul" p={0} m={0} style={{ listStyle: "none" }}>
        {approvals.map((approval) => (
          <ApprovalLine key={approval.id} approval={approval} />
        ))}
        {held.map(({ epic, child }) => (
          <Card
            key={`${epic}/${child.issue}`}
            withBorder
            shadow="xs"
            padding="sm"
            component="li"
          >
            <Group
              justify="space-between"
              align="flex-start"
              wrap="wrap"
              gap="md"
            >
              <Stack gap={4} style={{ flex: "1 1 300px", minWidth: 0 }}>
                <Group gap="xs" wrap="wrap">
                  <IdLink href={`/issues/${child.issue}`}>{child.issue}</IdLink>
                  <Text span size="sm">
                    {child.title}
                  </Text>
                  <StatusBadge status="held" />
                </Group>
                {child.hold && (
                  <Text
                    size="sm"
                    c="dimmed"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {child.hold}
                  </Text>
                )}
              </Stack>
              <IdLink href={`/epics/${epic}`}>{epic}</IdLink>
            </Group>
          </Card>
        ))}
      </Stack>
      <ReadOnlyNote />
    </>
  );
}
