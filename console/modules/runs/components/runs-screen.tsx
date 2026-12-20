"use client";

import { Group, SegmentedControl, Select } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useQueryStates } from "nuqs";
import { useEffect, useMemo, useState } from "react";

import { useActiveRuns, useEpics, useRuns } from "@/lib/factory/queries";
import { PHASE_COLUMNS, FACTORY_STATUSES } from "@/lib/factory/status";
import {
  RANGE_MS,
  RUN_GROUPS,
  RUN_RANGES,
  RUN_VIEWS,
  runsSearchParams,
} from "@/modules/runs/lib/search-params";
import { ActiveRunsTable } from "@/modules/ui/components/active-runs-table";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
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
        params.view === "timeline" ? inRange(all, from, now) : all,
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

  const options = (values: readonly string[], text: (v: string) => string) =>
    values.map((value) => ({ value, label: text(value) }));

  return (
    <PageLayout
      title={t("title")}
      actionRow={
        <Group gap="md" wrap="wrap" align="flex-end">
          <SegmentedControl
            aria-label={t("view")}
            value={params.view}
            onChange={(value) =>
              void setParams({
                view: value as (typeof RUN_VIEWS)[number],
              })
            }
            data={RUN_VIEWS.map((view) => ({
              value: view,
              label: t(`view_${view}`),
            }))}
          />
          {params.view === "timeline" && (
            <>
              <SegmentedControl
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
            aria-label={t("filterPhase")}
            placeholder={t("filterPhase")}
            clearable
            w={150}
            value={params.phase || null}
            onChange={(value) => void setParams({ phase: value ?? "" })}
            data={options(PHASE_COLUMNS, statusLabel)}
          />
          <Select
            aria-label={t("filterResult")}
            placeholder={t("filterResult")}
            clearable
            w={170}
            value={params.result || null}
            onChange={(value) => void setParams({ result: value ?? "" })}
            data={options(FACTORY_STATUSES, statusLabel)}
          />
          <Select
            aria-label={t("filterEpic")}
            placeholder={t("filterEpic")}
            clearable
            w={150}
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
    >
      <QueryBoundary query={runs}>
        {() =>
          params.view === "timeline" ? (
            <RunsTimeline
              runs={visible}
              from={from}
              to={now}
              group={params.group}
            />
          ) : (
            <>
              <Section
                title={t("active")}
                count={
                  (active.data ?? []).filter((run) => visibleIds.has(run.id))
                    .length
                }
                leadingGap={false}
              >
                <QueryBoundary query={active}>
                  {(list) => (
                    <ActiveRunsTable
                      runs={list.filter((run) => visibleIds.has(run.id))}
                    />
                  )}
                </QueryBoundary>
              </Section>
              <Section
                title={t("recent")}
                count={
                  (runs.data ?? []).filter((run) => visibleIds.has(run.id))
                    .length
                }
              >
                <RecentRunsTable
                  runs={(runs.data ?? []).filter((run) =>
                    visibleIds.has(run.id),
                  )}
                />
              </Section>
            </>
          )
        }
      </QueryBoundary>
    </PageLayout>
  );
}
