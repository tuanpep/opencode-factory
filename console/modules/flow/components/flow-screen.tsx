"use client";

import {
  Alert,
  Button,
  Checkbox,
  List,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import { IconChartAreaLine } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useQueryStates } from "nuqs";
import { useEffect, useMemo, useState } from "react";

import { useActiveRuns, useBoard, useEpics } from "@/lib/factory/queries";
import { PHASE_COLUMNS } from "@/lib/factory/status";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { FLOW_GROUPS, flowSearchParams } from "../lib/search-params";
import type { Phase } from "../lib/lanes";
import { CumulativeFlow } from "./cumulative-flow";
import { FlowLanes } from "./flow-lanes";
import { OpenEpics } from "./open-epics";

export function FlowScreen() {
  const t = useTranslations("Flow");
  const [params, setParams] = useQueryStates(flowSearchParams);
  const board = useBoard("unscoped");
  const epics = useEpics();
  const active = useActiveRuns();
  const [cfdOpen, setCfdOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const running = useMemo(
    () => new Set((active.data ?? []).map((run) => run.issue)),
    [active.data],
  );
  const phases: Phase[] = params.canceled
    ? [...PHASE_COLUMNS, "canceled"]
    : [...PHASE_COLUMNS];
  const open =
    board.data !== undefined
      ? PHASE_COLUMNS.filter((phase) => phase !== "done").reduce(
          (sum, phase) => sum + (board.data.columns[phase]?.length ?? 0),
          0,
        )
      : undefined;

  return (
    <PageLayout
      title={t("title")}
      // The lane board scrolls inside its own area; the page header and filters stay put.
      body="fixed"
      sub={
        open !== undefined ? (
          <span>{t("openCount", { count: open })}</span>
        ) : undefined
      }
      actionRow={
        <FilterBar
          label={t("filter")}
          placeholder={t("filter")}
          value={params.q}
          onChange={(value) => void setParams({ q: value })}
          summary={t("filterSummary", { query: params.q.trim() })}
          clearLabel={t("clearFilter")}
          onClear={() => void setParams({ q: "" })}
          aside={
            <>
              <SegmentedControl
                size="xs"
                aria-label={t("group")}
                value={params.group}
                onChange={(value) =>
                  void setParams({
                    group: value as (typeof FLOW_GROUPS)[number],
                  })
                }
                data={FLOW_GROUPS.map((group) => ({
                  value: group,
                  label: t(`group_${group}`),
                }))}
              />
              <Checkbox
                size="xs"
                label={t("showCanceled")}
                checked={params.canceled}
                onChange={(event) =>
                  void setParams({ canceled: event.currentTarget.checked })
                }
              />
              <Button
                variant={cfdOpen ? "light" : "default"}
                size="compact-sm"
                leftSection={<IconChartAreaLine size={14} />}
                aria-expanded={cfdOpen}
                onClick={() => setCfdOpen((value) => !value)}
              >
                {t("cfd.title")}
              </Button>
            </>
          }
        />
      }
    >
      <QueryBoundary query={board}>
        {(data) => (
          <Stack gap="sm" flex={1} mih={0}>
            <CumulativeFlow open={cfdOpen} />
            {data.problems.length > 0 && (
              <Alert color="orange" title={t("problems")}>
                <List size="sm" spacing={4}>
                  {data.problems.map((problem) => (
                    <List.Item key={problem.id}>
                      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                        {problem.id}: {problem.error}
                      </Text>
                    </List.Item>
                  ))}
                </List>
              </Alert>
            )}
            <OpenEpics />
            <FlowLanes
              columns={data.columns}
              phases={phases}
              epics={epics.data}
              text={params.q}
              groupByEpic={params.group === "epic"}
              now={now}
              running={running}
            />
          </Stack>
        )}
      </QueryBoundary>
    </PageLayout>
  );
}
