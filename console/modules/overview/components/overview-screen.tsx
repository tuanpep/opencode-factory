"use client";

import { Alert, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { Board } from "opencode-factory/api";

import { formatCost } from "@/lib/factory/format";
import {
  useActiveRuns,
  useBoard,
  useEpics,
  useRuns,
} from "@/lib/factory/queries";
import {
  costToday,
  heldChildren,
  openIssueCount,
  pendingApprovals,
  stoppedEpics,
  stuckRuns,
} from "@/lib/factory/summary";
import { PhasePreviewBoard } from "@/modules/board/components/board-columns";
import { ActiveRunsTable } from "@/modules/runs/components/active-runs-table";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { WaitingList } from "./approval-list";

function Stat({
  label,
  value,
  hot = false,
}: {
  label: string;
  value: string | number;
  hot?: boolean;
}) {
  return (
    <Paper
      withBorder
      shadow="xs"
      p="sm"
      bg={hot ? "var(--f-warn-soft)" : undefined}
    >
      <Text
        size="xl"
        fw={650}
        lh={1.2}
        ff="tabular-nums"
        c={hot ? "var(--f-warn)" : undefined}
        data-kpi={label}
        component="div"
      >
        {value}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Paper>
  );
}

/** The board at a glance: each column's count and its first few IDs. */
export function PhaseSummary({ board: data }: { board: Board }) {
  return <PhasePreviewBoard board={data} />;
}

export function OverviewScreen() {
  const t = useTranslations("Overview");
  const boardQuery = useBoard();
  const active = useActiveRuns();
  const epics = useEpics();
  const runs = useRuns({ limit: 200 });

  const stuck = stuckRuns(active.data ?? []);
  const stopped = stoppedEpics(epics.data ?? []);
  const waiting =
    boardQuery.data && epics.data
      ? pendingApprovals(boardQuery.data).length +
        heldChildren(epics.data).length
      : undefined;

  return (
    <>
      <PageTitle title={t("title")}>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm" maw={680}>
          <Stat
            label={t("kpiWaiting")}
            value={waiting ?? "-"}
            hot={(waiting ?? 0) > 0}
          />
          <Stat label={t("kpiRunning")} value={active.data?.length ?? "-"} />
          <Stat
            label={t("kpiOpen")}
            value={boardQuery.data ? openIssueCount(boardQuery.data) : "-"}
          />
          <Stat
            label={t("kpiCost")}
            value={runs.data ? formatCost(costToday(runs.data)) : "-"}
          />
        </SimpleGrid>
      </PageTitle>

      {(stuck.length > 0 || stopped.length > 0) && (
        <Stack gap="sm" mb="md">
          {stuck.map((run) => (
            <Alert
              key={run.id}
              color="orange"
              title={t("stuckRun", { issue: run.issue })}
            >
              {run.stuck} <IdLink href={`/runs/${run.id}`}>{run.id}</IdLink>
            </Alert>
          ))}
          {stopped.map((epic) => (
            <Alert
              key={epic.state.epic}
              color="orange"
              title={t("stoppedEpic", { epic: epic.state.epic })}
            >
              <IdLink href={`/epics/${epic.state.epic}`}>
                {epic.state.title}
              </IdLink>
            </Alert>
          ))}
        </Stack>
      )}

      <Section title={t("waiting")} count={waiting}>
        <QueryBoundary query={boardQuery}>
          {(data) => (
            <QueryBoundary query={epics}>
              {(list) => (
                <WaitingList
                  approvals={pendingApprovals(data)}
                  held={heldChildren(list)}
                />
              )}
            </QueryBoundary>
          )}
        </QueryBoundary>
      </Section>

      <Section title={t("running")} count={active.data?.length}>
        <QueryBoundary query={active}>
          {(list) => <ActiveRunsTable runs={list} />}
        </QueryBoundary>
      </Section>

      <Section title={t("board")}>
        <QueryBoundary query={boardQuery}>
          {(data) => <PhaseSummary board={data} />}
        </QueryBoundary>
      </Section>
    </>
  );
}
