"use client";

import { useTranslations } from "next-intl";
import { useQueryState } from "nuqs";

import { useActiveRuns, useRuns } from "@/lib/factory/queries";
import { runsSearchParams } from "@/modules/runs/lib/search-params";
import { ActiveRunsTable } from "@/modules/ui/components/active-runs-table";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { RecentRunsTable } from "@/modules/ui/components/recent-runs-table";

export function RunsScreen() {
  const t = useTranslations("Runs");
  const [issue, setIssue] = useQueryState("issue", runsSearchParams.issue);
  const active = useActiveRuns();
  const runs = useRuns({ limit: 100 });
  const needle = issue.trim().toLowerCase();

  return (
    <PageLayout
      title={t("title")}
      actionRow={
        <FilterBar
          label={t("filterIssue")}
          placeholder={t("filterIssue")}
          value={issue}
          onChange={(value) => void setIssue(value || null)}
          summary={
            needle
              ? t("filterIssueSummary", { query: issue.trim() })
              : undefined
          }
          clearLabel={t("clearFilter")}
          onClear={() => void setIssue(null)}
        />
      }
    >
      <Section
        title={t("active")}
        count={active.data?.length}
        leadingGap={false}
      >
        <QueryBoundary query={active}>
          {(list) => <ActiveRunsTable runs={list} />}
        </QueryBoundary>
      </Section>
      <Section title={t("recent")} count={runs.data?.length}>
        <QueryBoundary query={runs}>
          {(list) => (
            <RecentRunsTable
              runs={
                needle
                  ? list.filter((run) =>
                      run.issue.toLowerCase().includes(needle),
                    )
                  : list
              }
            />
          )}
        </QueryBoundary>
      </Section>
    </PageLayout>
  );
}
