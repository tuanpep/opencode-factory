"use client";

import { Table, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { RunHealth } from "opencode-factory/api";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { runHealthStatus } from "@/lib/factory/status";
import { toolStatusKey } from "@/lib/factory/run-activity";
import { IdLink } from "@/modules/ui/components/id-link";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { variantText } from "@/theme/status";
import { TableFrame } from "@/modules/ui/components/table-frame";

export function ActiveRunsTable({ runs }: { runs: RunHealth[] }) {
  const t = useTranslations("Runs");
  if (runs.length === 0) return null;
  return (
    <TableFrame>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t("issue")}</Table.Th>
          <Table.Th>{t("phase")}</Table.Th>
          <Table.Th>{t("state")}</Table.Th>
          <Table.Th>{t("lastTool")}</Table.Th>
          <Table.Th>{t("idle")}</Table.Th>
          <Table.Th>{t("steps")}</Table.Th>
          <Table.Th>{t("cost")}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {runs.map((run) => (
          <Table.Tr key={run.id}>
            <Table.Td data-label={t("issue")}>
              <IdLink href={`/runs/${run.id}`}>{run.issue}</IdLink>
            </Table.Td>
            <Table.Td data-label={t("phase")}>
              <StatusBadge status={run.phase} />
            </Table.Td>
            <Table.Td data-label={t("state")}>
              <StatusBadge status={runHealthStatus(run)} />
              {run.stuck && (
                <Text size="xs" c={variantText("warning")} mt={2}>
                  {run.stuck}
                </Text>
              )}
            </Table.Td>
            <Table.Td data-label={t("lastTool")}>
              {run.activity?.tool
                ? `${run.activity.tool.name} (${
                    t.has(toolStatusKey(run.activity.tool.status))
                      ? t(toolStatusKey(run.activity.tool.status))
                      : run.activity.tool.status
                  })`
                : "-"}
            </Table.Td>
            <Table.Td data-label={t("idle")}>
              {formatDuration(run.idleSeconds)}
            </Table.Td>
            <Table.Td data-label={t("steps")}>
              {run.activity?.steps ?? "-"}
            </Table.Td>
            <Table.Td data-label={t("cost")}>
              {formatCost(run.activity?.cost)}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </TableFrame>
  );
}
