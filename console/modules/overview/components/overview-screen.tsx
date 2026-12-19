"use client";

import { Anchor, SimpleGrid, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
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
import { CompactActiveRunsList } from "@/modules/ui/components/compact-active-runs-list";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { WaitingList } from "./approval-list";
import { EpicSnapshot } from "./epic-snapshot";
import { FocusAlerts } from "./focus-alerts";
import { KpiStrip } from "./kpi-strip";
import { PhasePreviewBoard } from "./phase-preview-board";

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

  const kpis = [
    {
      label: t("kpiWaiting"),
      value: waiting ?? "-",
      hot: (waiting ?? 0) > 0,
    },
    {
      label: t("kpiRunning"),
      value: active.data?.length ?? "-",
      href: "/runs",
      linkLabel: t("kpiLinkRuns"),
    },
    {
      label: t("kpiOpen"),
      value: boardQuery.data ? openIssueCount(boardQuery.data) : "-",
      href: "/board",
      linkLabel: t("kpiLinkBoard"),
    },
    {
      label: t("kpiCost"),
      value: runs.data ? formatCost(costToday(runs.data)) : "-",
      href: "/runs",
      linkLabel: t("kpiLinkRuns"),
    },
  ];

  return (
    <PageLayout title={t("title")}>
      <Stack gap="xl">
        <KpiStrip items={kpis} />
        <FocusAlerts stuck={stuck} stopped={stopped} />

        <Section title={t("waiting")} count={waiting} leadingGap={false}>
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

        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="xl">
          <Section
            title={t("running")}
            count={active.data?.length}
            leadingGap={false}
            aside={
              <Anchor component={Link} href="/runs" size="sm">
                {t("viewRuns")}
              </Anchor>
            }
          >
            <QueryBoundary query={active}>
              {(list) => <CompactActiveRunsList runs={list} max={6} />}
            </QueryBoundary>
          </Section>

          <Section
            title={t("epics")}
            count={epics.data?.length}
            leadingGap={false}
            aside={
              <Anchor component={Link} href="/epics" size="sm">
                {t("viewEpics")}
              </Anchor>
            }
          >
            <QueryBoundary query={epics}>
              {(list) => <EpicSnapshot epics={list} />}
            </QueryBoundary>
          </Section>
        </SimpleGrid>

        <Section
          title={t("pipeline")}
          leadingGap={false}
          aside={
            <Anchor component={Link} href="/board" size="sm">
              {t("openBoard")}
            </Anchor>
          }
        >
          <QueryBoundary query={boardQuery}>
            {(data) => <PhasePreviewBoard board={data} />}
          </QueryBoundary>
        </Section>
      </Stack>
    </PageLayout>
  );
}
