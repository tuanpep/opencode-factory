"use client";

import { Alert } from "@mantine/core";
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
import { PHASE_COLUMNS } from "@/lib/factory/status";
import board from "@/modules/board/components/board.module.css";
import { ActiveRunsTable } from "@/modules/runs/components/active-runs-table";
import { IdLink } from "@/modules/ui/components/id-link";
import { Count, PageTitle, Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { WaitingList } from "./approval-list";
import classes from "./overview.module.css";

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
    <div className={classes.stat} data-hot={hot || undefined}>
      <b data-kpi={label}>{value}</b>
      <span>{label}</span>
    </div>
  );
}

const PREVIEW = 3;

/** The board at a glance: each column's count and its first few IDs. */
export function PhaseSummary({ board: data }: { board: Board }) {
  const phase = useTranslations("Status");
  const t = useTranslations("Overview");
  return (
    <div className={board.board}>
      {PHASE_COLUMNS.map((name) => {
        const cards = data.columns[name] ?? [];
        return (
          <section
            key={name}
            className={board.column}
            data-terminal={name === "done" || undefined}
            aria-label={phase(name)}
          >
            <h3 className={board.heading}>
              {phase(name)} <Count value={cards.length} />
            </h3>
            {cards.slice(0, PREVIEW).map((card) => (
              <div key={card.id} className={board.peek} title={card.title}>
                <IdLink href={`/issues/${card.id}`}>{card.id}</IdLink>
                <span>{card.title}</span>
              </div>
            ))}
            {cards.length > PREVIEW && (
              <span className={board.more}>
                {t("more", { count: cards.length - PREVIEW })}
              </span>
            )}
          </section>
        );
      })}
    </div>
  );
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
        <div className={classes.stats}>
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
        </div>
      </PageTitle>

      {(stuck.length > 0 || stopped.length > 0) && (
        <div className={classes.banners}>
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
        </div>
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
