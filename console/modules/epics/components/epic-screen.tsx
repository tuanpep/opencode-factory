"use client";

import { Alert, List, Progress, Stack, Table, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { EpicView } from "opencode-factory/api";

import { groupByWave } from "@/lib/factory/epic";
import { useEpic } from "@/lib/factory/queries";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { TableFrame } from "@/modules/ui/components/table-frame";
export function EpicDetails({ view }: { view: EpicView }) {
  const t = useTranslations("Epics");
  const groups = groupByWave(view.rows);
  const merged = view.rows.filter(
    (row) => row.status === "merged" || row.status === "closed",
  ).length;
  const total = view.rows.length;
  return (
    <>
      <DetailBreadcrumbs section="epics" id={view.epic} />
      <PageTitle
        title={
          <>
            <Text span ff="monospace" fz="0.85em" fw={600}>
              {view.epic}
            </Text>{" "}
            {view.title}{" "}
            <StatusBadge
              status={
                view.stopped
                  ? "stuck"
                  : view.running
                    ? "running"
                    : view.state?.status === "finished"
                      ? "done"
                      : "waiting"
              }
            />
          </>
        }
        sub={
          total > 0 && (
            <Stack gap={4} miw={240}>
              <Progress
                value={(merged / total) * 100}
                color="green"
                size={6}
                radius="xl"
                aria-label={t("landed", { merged, total })}
              />
              <span>{t("landed", { merged, total })}</span>
            </Stack>
          )
        }
      />
      <Stack gap="sm">
        {view.problems.length > 0 && (
          <Alert color="red" title={t("problems")}>
            <List size="sm">
              {view.problems.map((problem) => (
                <List.Item key={problem}>{problem}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {view.unapproved.length > 0 && (
          <Alert color="orange" title={t("unapproved")}>
            {view.unapproved.join(", ")}
          </Alert>
        )}
      </Stack>
      {groups.length === 0 && <Empty>{t("noChildren")}</Empty>}
      {groups.map(({ wave, rows }) => (
        <Section
          key={String(wave)}
          title={wave === undefined ? t("noWave") : t("wave", { wave })}
          count={rows.length}
        >
          <TableFrame minWidth={640}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("issue")}</Table.Th>
                <Table.Th>{t("status")}</Table.Th>
                <Table.Th>{t("attempts")}</Table.Th>
                <Table.Th>{t("note")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row) => (
                <Table.Tr key={row.id}>
                  <Table.Td>
                    <IdLink href={`/issues/${row.id}`}>{row.id}</IdLink>
                    <Text size="sm">{row.title}</Text>
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge status={row.status} />
                  </Table.Td>
                  <Table.Td>{row.attempts}</Table.Td>
                  <Table.Td>
                    {row.child?.hold ? (
                      <Text size="sm" c="var(--f-warn)">
                        {row.child.holdKind ? `${row.child.holdKind}: ` : ""}
                        {row.child.hold}
                      </Text>
                    ) : (
                      "-"
                    )}
                    {row.deps.length > 0 && (
                      <Text size="xs" c="dimmed">
                        {t("after", { deps: row.deps.join(", ") })}
                      </Text>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </TableFrame>
        </Section>
      ))}
    </>
  );
}

export function EpicScreen() {
  const { id } = useParams<{ id: string }>();
  const epic = useEpic(id);
  return (
    <QueryBoundary query={epic}>
      {(view) => <EpicDetails view={view} />}
    </QueryBoundary>
  );
}
