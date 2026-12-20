"use client";

import { Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { rankAttention } from "@/lib/factory/attention";
import {
  useActiveRuns,
  useBoard,
  useCapacity,
  useEpics,
  useStats,
} from "@/lib/factory/queries";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { todayFromStats } from "../lib/today";
import { AgentTiles } from "./agent-tiles";
import { AttentionQueue } from "./attention-queue";
import { CapacityStrip } from "./capacity-strip";
import { TodayRow } from "./today-row";

export function NowScreen() {
  const t = useTranslations("Now");
  const board = useBoard();
  const active = useActiveRuns();
  const epics = useEpics();
  const capacity = useCapacity();
  const stats = useStats("7d", "day");

  const items = useMemo(
    () =>
      rankAttention({
        board: board.data,
        runs: active.data,
        epics: epics.data,
      }),
    [board.data, active.data, epics.data],
  );
  const today = useMemo(
    () =>
      stats.data
        ? todayFromStats(stats.data, Date.parse(stats.data.until))
        : undefined,
    [stats.data],
  );

  return (
    <PageLayout title={t("title")}>
      <Stack gap="xl">
        <QueryBoundary query={capacity}>
          {(data) => <CapacityStrip capacity={data} />}
        </QueryBoundary>

        <Section
          title={t("attention.title")}
          count={items.length}
          leadingGap={false}
        >
          <QueryBoundary query={board}>
            {(boardData) => (
              <QueryBoundary query={epics}>
                {(epicList) => (
                  <QueryBoundary query={active}>
                    {(runList) => (
                      <AttentionQueue
                        items={items}
                        runs={runList}
                        approvals={boardData.approvals}
                        epics={epicList}
                      />
                    )}
                  </QueryBoundary>
                )}
              </QueryBoundary>
            )}
          </QueryBoundary>
        </Section>

        <Section
          title={t("agents.title")}
          count={active.data?.length}
          leadingGap={false}
        >
          <QueryBoundary query={active}>
            {(list) => <AgentTiles runs={list} />}
          </QueryBoundary>
        </Section>

        <Section title={t("today.title")} leadingGap={false}>
          <QueryBoundary query={stats}>
            {() => (today ? <TodayRow today={today} /> : null)}
          </QueryBoundary>
        </Section>
      </Stack>
    </PageLayout>
  );
}
