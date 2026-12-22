"use client";

import { Box, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

import { rankAttention } from "@/lib/factory/attention";
import { epicHasActiveRun } from "@/lib/factory/epic";
import { attentionCount } from "@/lib/factory/notify";
import {
  useActiveRuns,
  useBoard,
  useCapacity,
  useEpics,
  useStats,
} from "@/lib/factory/queries";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Panel } from "@/modules/ui/components/panel";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { epicsInProgress, runsInProgress } from "../lib/progress";
import { todayFromStats } from "../lib/today";
import { AttentionQueue } from "./attention-queue";
import { EpicsList } from "./in-progress";
import { RunningTable } from "./running-table";
import { StatusBar } from "./status-bar";

export function NowScreen() {
  const t = useTranslations("Now");
  const board = useBoard();
  const active = useActiveRuns();
  const epics = useEpics();
  const capacity = useCapacity();
  const stats = useStats("7d", "day");
  const phaseStats = useStats("7d", "phase");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // A cached wait can expire even when the server or stream is unavailable.
  const waits = board.data?.attention;
  useEffect(() => {
    const next = Math.min(
      ...(waits ?? []).flatMap(({ reason, retryAt }) => {
        const at = reason === "backoff" && retryAt ? Date.parse(retryAt) : NaN;
        return at > nowMs ? [at] : [];
      }),
    );
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNowMs(Date.now()),
      Math.min(2_147_483_647, Math.max(0, next - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [waits, nowMs]);

  const items = useMemo(
    () =>
      rankAttention(
        { board: board.data, runs: active.data, epics: epics.data },
        nowMs,
      ),
    [board.data, active.data, epics.data, nowMs],
  );
  const progressEpics = useMemo(
    () => epicsInProgress(epics.data ?? [], active.data),
    [epics.data, active.data],
  );
  const epicCounts = useMemo(() => {
    const list = epics.data;
    if (!list) return undefined;
    const runs = active.data;
    return {
      running: list.filter(
        (summary) => summary.running || epicHasActiveRun(summary, runs),
      ).length,
      stopped: list.filter(
        (summary) => summary.stopped && !epicHasActiveRun(summary, runs),
      ).length,
      total: list.length,
    };
  }, [epics.data, active.data]);
  const progressRuns = useMemo(
    () => runsInProgress(active.data ?? [], phaseStats.data, epics.data),
    [active.data, phaseStats.data, epics.data],
  );
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    for (const cards of Object.values(board.data?.columns ?? {}))
      for (const card of cards ?? []) map.set(card.id, card.title);
    return map;
  }, [board.data]);
  const today = useMemo(
    () =>
      stats.data
        ? todayFromStats(stats.data, Date.parse(stats.data.until))
        : undefined,
    [stats.data],
  );

  return (
    <PageLayout title={t("title")}>
      <Stack gap="sm">
        <StatusBar
          capacity={capacity}
          stats={stats}
          today={today}
          epics={epicCounts}
        />

        <Box className="now-grid">
          <Stack gap="sm" style={{ minWidth: 0 }}>
            <Panel title={t("attention.title")} count={attentionCount(items)}>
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
            </Panel>

            <Panel title={t("running.title")} count={active.data?.length}>
              <QueryBoundary query={active}>
                {(runList) => (
                  <RunningTable
                    runs={runList}
                    progress={progressRuns}
                    titles={titles}
                  />
                )}
              </QueryBoundary>
            </Panel>
          </Stack>

          <Panel title={t("epics.title")} count={progressEpics.length}>
            <QueryBoundary query={epics}>
              {() => <EpicsList epics={progressEpics} />}
            </QueryBoundary>
          </Panel>
        </Box>
      </Stack>
    </PageLayout>
  );
}
