"use client";

import { Group, Stack, Text } from "@mantine/core";
import type { Approval } from "opencode-factory/api";

import { IdLink } from "@/modules/ui/components/id-link";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import {
  StatusBadge,
  useStatusLabel,
} from "@/modules/ui/components/status-badge";

export function ApprovalLine({ approval }: { approval: Approval }) {
  const { report } = approval;
  const label = useStatusLabel();
  const destination = report.to ?? report.outcome;
  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
      <Stack gap={4} maw="100%" style={{ flex: "1 1 300px", minWidth: 0 }}>
        <Group gap="xs" wrap="wrap">
          <IdLink href={`/issues/${report.issue}`}>{report.issue}</IdLink>
          <StatusBadge status={report.phase} />
          <Text span c="dimmed" aria-hidden>
            →
          </Text>
          <Text span fw={600}>
            {destination ? label(destination) : "-"}
          </Text>
          <StatusBadge status={approval.status} />
        </Group>
        {report.reason && (
          <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            {report.reason}
          </Text>
        )}
      </Stack>
      <RelativeTime
        iso={approval.requestedAt}
        size="sm"
        c="dimmed"
        style={{ flexShrink: 0 }}
      />
    </Group>
  );
}
