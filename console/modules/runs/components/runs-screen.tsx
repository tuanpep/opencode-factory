"use client";

import { Group, SegmentedControl, Select, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useQueryStates } from "nuqs";
import { useEffect, useMemo, useState } from "react";

import { useActiveRuns, useEpics, useRuns } from "@/lib/factory/queries";
import { formatCost } from "@/lib/factory/format";
import { PHASE_COLUMNS, FACTORY_STATUSES } from "@/lib/factory/status";
import {
  RANGE_MS,
  RUN_GROUPS,
  RUN_RANGES,
  runsSearchParams,
} from "@/modules/runs/lib/search-params";
import { ActiveRunsTable } from "@/modules/ui/components/active-runs-table";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Panel } from "@/modules/ui/components/panel";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { RecentRunsTable } from "@/modules/ui/components/recent-runs-table";
import { useStatusLabel } from "@/modules/ui/components/status-badge";

import { filterRuns, inRange, timelineRuns } from "../lib/timeline";
import { RunsTimeline } from "./runs-timeline";

export function RunsScreen() {
  const t = useTranslations("Runs");
  const statusLabel = useStatusLabel();
  const [params, setParams] = useQueryStates(runsSearchParams);
  const active = useActiveRuns();
  const runs = useRuns({ limit: 500 });
  const epics = useEpics();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const needle = params.issue.trim();
  const filters = {
    issue: params.issue,
    phase: params.phase,
    result: params.result,
    epic: params.epic,
  };
  const from = now - RANGE_MS[params.range];

  const all = useMemo(
    () => timelineRuns(active.data ?? [], runs.data ?? [], epics.data, now),
    [active.data, runs.data, epics.data, now],
  );
  const visible = useMemo(
    () =>
      filterRuns(
        params.view === "table" ? all : inRange(all, from, now),
        filters,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      all,
      params.view,
      from,
      now,
      params.issue,
      params.phase,
      params.result,
      params.epic,
    ],
  );
  const visibleIds = new Set(visible.map((run) => run.id));

  const failed = visible.filter((run) => run.status === "failed").length;
  const cost =
    (runs.data ?? [])
      .filter((run) => visibleIds.has(run.id))
      .reduce((sum, run) => sum + (run.usage?.cost ?? 0), 0) +
    (active.data ?? [])
      .filter((run) => visibleIds.has(run.id))
      .reduce((sum, run) => sum + (run.activity?.cost ?? 0), 0);

  const options = (values: readonly string[], text: (v: string) => string) =>
    values.map((value) => ({ value, label: text(value) }));

  return (
    <PageLayout
      title={t("title")}
      actionRow={
        <Group gap="sm" wrap="wrap" align="center">
          {params.view !== "table" && (
            <>
              <SegmentedControl
                size="xs"
                aria-label={t("range")}
                value={params.range}
                onChange={(value) =>
                  void setParams({
                    range: value as (typeof RUN_RANGES)[number],
                  })
                }
                data={RUN_RANGES.map((range) => ({
                  value: range,
                  label: t(`range_${range}`),
                }))}
              />
              <SegmentedControl
                size="xs"
                aria-label={t("group")}
                value={params.group}
                onChange={(value) =>
                  void setParams({
                    group: value as (typeof RUN_GROUPS)[number],
                  })
                }
                data={RUN_GROUPS.map((group) => ({
                  value: group,
                  label: t(`group_${group}`),
                }))}
              />
            </>
          )}
          <Select
            size="xs"
            aria-label={t("filterPhase")}
            placeholder={t("filterPhase")}
            clearable
            w={120}
            value={params.phase || null}
            onChange={(value) => void setParams({ phase: value ?? "" })}
            data={options(PHASE_COLUMNS, statusLabel)}
          />
          <Select
            size="xs"
            aria-label={t("filterResult")}
            placeholder={t("filterResult")}
            clearable
            w={130}
            value={params.result || null}
            onChange={(value) => void setParams({ result: value ?? "" })}
            data={options(FACTORY_STATUSES, statusLabel)}
          />
          <Select
            size="xs"
            aria-label={t("filterEpic")}
            placeholder={t("filterEpic")}
            clearable
            w={120}
            value={params.epic || null}
            onChange={(value) => void setParams({ epic: value ?? "" })}
            data={(epics.data ?? []).map((summary) => summary.state.epic)}
          />
          <FilterBar
            label={t("filterIssue")}
            placeholder={t("filterIssue")}
            value={params.issue}
            onChange={(value) => void setParams({ issue: value })}
            summary={
              needle ? t("filterIssueSummary", { query: needle }) : undefined
            }
            clearLabel={t("clearFilter")}
            onClear={() => void setParams({ issue: "" })}
          />
        </Group>
      }
      titleAside={
        <Text size="xs" c="dimmed" className="tnum" data-testid="runs-summary">
          {t("summary", {
            count: visible.length,
            failed,
            cost: formatCost(cost),
          })}
        </Text>
      }
    >
      <QueryBoundary query={runs}>
        {() => (
          <Stack gap="sm">
            {params.view !== "table" && (
              <Panel title={t("timeline")} count={visible.length} padded>
                <RunsTimeline
                  runs={visible}
                  from={from}
                  to={now}
                  group={params.group}
                />
              </Panel>
            )}
            <Panel title={t("runsTitle")} count={visible.length}>
              <QueryBoundary query={active}>
                {(list) => (
                  <>
                    <ActiveRunsTable
                      runs={list.filter((run) => visibleIds.has(run.id))}
                    />
                    <RecentRunsTable
                      runs={(runs.data ?? []).filter((run) =>
                        visibleIds.has(run.id),
                      )}
                    />
                  </>
                )}
              </QueryBoundary>
            </Panel>
          </Stack>
        )}
      </QueryBoundary>
    </PageLayout>
  );
}
