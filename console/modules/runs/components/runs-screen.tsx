"use client";

import { TextInput } from "@mantine/core";
import { useTranslations } from "next-intl";
import { parseAsString, useQueryState } from "nuqs";

import { useActiveRuns, useRuns } from "@/lib/factory/queries";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { ActiveRunsTable } from "./active-runs-table";
import { RecentRunsTable } from "./recent-runs-table";

export function RunsScreen() {
  const t = useTranslations("Runs");
  const [issue, setIssue] = useQueryState(
    "issue",
    parseAsString.withDefault(""),
  );
  const active = useActiveRuns();
  const runs = useRuns({ limit: 100 });
  const needle = issue.trim().toLowerCase();

  return (
    <>
      <PageTitle title={t("title")} />
      <Section title={t("active")} count={active.data?.length}>
        <QueryBoundary query={active}>
          {(list) => <ActiveRunsTable runs={list} />}
        </QueryBoundary>
      </Section>
      <Section
        title={t("recent")}
        aside={
          <TextInput
            size="xs"
            w={220}
            aria-label={t("filterIssue")}
            placeholder={t("filterIssue")}
            value={issue}
            onChange={(event) =>
              void setIssue(event.currentTarget.value || null)
            }
          />
        }
      >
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
    </>
  );
}
