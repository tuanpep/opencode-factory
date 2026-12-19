"use client";

import { Table } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { EpicSummary } from "opencode-factory/api";

import { useEpics } from "@/lib/factory/queries";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageTitle } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { TableFrame } from "@/modules/ui/components/table-frame";

export function epicStatus(summary: EpicSummary): string {
  if (summary.stopped) return "stuck";
  if (summary.running) return "running";
  return summary.state.status === "finished" ? "done" : "waiting";
}

export function EpicsTable({ epics }: { epics: EpicSummary[] }) {
  const t = useTranslations("Epics");
  if (epics.length === 0) return <Empty>{t("none")}</Empty>;
  return (
    <TableFrame minWidth={640}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t("epic")}</Table.Th>
          <Table.Th>{t("name")}</Table.Th>
          <Table.Th>{t("status")}</Table.Th>
          <Table.Th>{t("merged")}</Table.Th>
          <Table.Th>{t("held")}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {epics.map((summary) => (
          <Table.Tr key={summary.state.epic}>
            <Table.Td>
              <IdLink href={`/epics/${summary.state.epic}`}>
                {summary.state.epic}
              </IdLink>
            </Table.Td>
            <Table.Td>{summary.state.title}</Table.Td>
            <Table.Td>
              <StatusBadge status={epicStatus(summary)} />
            </Table.Td>
            <Table.Td>{`${summary.merged} / ${summary.started}${summary.planned ? ` (${t("planned", { count: summary.planned })})` : ""}`}</Table.Td>
            <Table.Td>{summary.held}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </TableFrame>
  );
}

export function EpicsScreen() {
  const t = useTranslations("Epics");
  const epics = useEpics();
  return (
    <>
      <PageTitle title={t("title")} />
      <QueryBoundary query={epics}>
        {(list) => <EpicsTable epics={list} />}
      </QueryBoundary>
    </>
  );
}
