"use client";

import { Table } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useQueryState } from "nuqs";
import type { EpicSummary } from "opencode-factory/api";

import { epicStatus } from "@/lib/factory/epic";
import { useEpics } from "@/lib/factory/queries";
import { epicsSearchParams } from "@/modules/epics/lib/search-params";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { TableFrame } from "@/modules/ui/components/table-frame";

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

function filterEpics(epics: EpicSummary[], text: string): EpicSummary[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return epics;
  return epics.filter(
    (summary) =>
      summary.state.epic.toLowerCase().includes(needle) ||
      summary.state.title.toLowerCase().includes(needle),
  );
}

export function EpicsList({
  epics,
  text,
}: {
  epics: EpicSummary[];
  text: string;
}) {
  const t = useTranslations("Epics");
  const filtered = filterEpics(epics, text);
  if (filtered.length === 0) {
    const isFiltering = text.trim().length > 0;
    return (
      <Empty>
        {isFiltering && epics.length > 0 ? t("filterNoMatch") : t("none")}
      </Empty>
    );
  }
  return <EpicsTable epics={filtered} />;
}

export function EpicsScreen() {
  const t = useTranslations("Epics");
  const [text, setText] = useQueryState("q", epicsSearchParams.q);
  const epics = useEpics();
  return (
    <PageLayout
      title={t("title")}
      actionRow={
        <FilterBar
          label={t("filter")}
          placeholder={t("filter")}
          value={text}
          onChange={(value) => void setText(value || null)}
          summary={t("filterSummary", { query: text.trim() })}
          clearLabel={t("clearFilter")}
          onClear={() => void setText(null)}
        />
      }
    >
      <QueryBoundary query={epics}>
        {(list) => <EpicsList epics={list} text={text} />}
      </QueryBoundary>
    </PageLayout>
  );
}
