"use client";

import { Table } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { RunRecord } from "opencode-factory/api";

import {
  formatCost,
  formatDuration,
  formatTime,
  formatTokens,
  secondsBetween,
} from "@/lib/factory/format";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { TableFrame } from "@/modules/ui/components/table-frame";

export function RecentRunsTable({ runs }: { runs: RunRecord[] }) {
  const t = useTranslations("Runs");
  if (runs.length === 0) return <Empty flush>{t("noneRecent")}</Empty>;
  return (
    <TableFrame minWidth={820}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t("run")}</Table.Th>
          <Table.Th>{t("issue")}</Table.Th>
          <Table.Th>{t("phase")}</Table.Th>
          <Table.Th>{t("result")}</Table.Th>
          <Table.Th>{t("outcome")}</Table.Th>
          <Table.Th>{t("duration")}</Table.Th>
          <Table.Th>{t("steps")}</Table.Th>
          <Table.Th>{t("tools")}</Table.Th>
          <Table.Th>{t("tokens")}</Table.Th>
          <Table.Th>{t("cost")}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {runs.map((run) => (
          <Table.Tr key={run.id}>
            <Table.Td>
              <IdLink
                href={`/runs/${run.id}`}
                title={formatTime(run.startedAt)}
              >
                {run.id}
              </IdLink>
            </Table.Td>
            <Table.Td>
              <IdLink href={`/issues/${run.issue}`}>{run.issue}</IdLink>
            </Table.Td>
            <Table.Td>
              <StatusBadge status={run.phase} />
            </Table.Td>
            <Table.Td>
              <StatusBadge status={run.result} />
            </Table.Td>
            <Table.Td>{run.outcome ?? "-"}</Table.Td>
            <Table.Td>
              {formatDuration(secondsBetween(run.startedAt, run.endedAt))}
            </Table.Td>
            <Table.Td>{run.usage?.steps ?? "-"}</Table.Td>
            <Table.Td>{run.usage?.tools ?? "-"}</Table.Td>
            <Table.Td>{formatTokens(run.usage?.tokens)}</Table.Td>
            <Table.Td>{formatCost(run.usage?.cost)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </TableFrame>
  );
}
