"use client";

import { Code, Group, Stack, Tabs, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { RunActivity, RunHealth, RunRecord } from "opencode-factory/api";

import {
  formatCost,
  formatDuration,
  formatTime,
  formatTokens,
  secondsBetween,
} from "@/lib/factory/format";
import { useActiveRuns, useRuns } from "@/lib/factory/queries";
import { activityStatus, toolStatusKey } from "@/lib/factory/run-activity";
import { CopyButton } from "@/modules/ui/components/copy-button";
import { DetailPanel } from "@/modules/ui/components/detail-panel";
import { Fact, FactGrid } from "@/modules/ui/components/fact-grid";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

import { RunLog } from "./run-log";
import { RunTrace } from "./run-trace";

export function RunDetails({
  id,
  active,
  record,
}: {
  id: string;
  active: RunHealth | undefined;
  record: RunRecord | undefined;
}) {
  const t = useTranslations("Runs");
  const issue = active?.issue ?? record?.issue;
  const session =
    active?.session ?? active?.activity?.session ?? record?.session;
  const activity: RunActivity | undefined = active?.activity;
  const usage = record?.usage;
  const cost = activity?.cost ?? usage?.cost;
  const tokens = activity?.tokens ?? usage?.tokens;

  return (
    <PageLayout
      breadcrumbs={<DetailBreadcrumbs section="runs" id={id} />}
      title={
        <Group gap="sm" wrap="wrap">
          <Text span ff="monospace" fz="0.85em" fw={600}>
            {id}
          </Text>
          <StatusBadge
            status={active ? activityStatus(active) : record?.result}
          />
        </Group>
      }
    >
      <Stack gap="lg">
        <DetailPanel>
          <FactGrid>
            <Fact label={t("issue")}>
              {issue ? <IdLink href={`/issues/${issue}`}>{issue}</IdLink> : "-"}
            </Fact>
            <Fact label={t("phase")}>
              <StatusBadge status={active?.phase ?? record?.phase} />
            </Fact>
            <Fact label={t("startedAt")}>
              {formatTime(active?.startedAt ?? record?.startedAt)}
            </Fact>
            <Fact label={t("duration")}>
              {formatDuration(
                active
                  ? active.elapsedSeconds
                  : secondsBetween(record?.startedAt, record?.endedAt),
              )}
            </Fact>
            <Fact label={t("steps")}>
              {activity?.steps ?? usage?.steps ?? "-"}
            </Fact>
            <Fact label={t("tools")}>
              {activity
                ? `${activity.tools} (${activity.toolErrors} ${t("errors")})`
                : usage
                  ? `${usage.tools} (${usage.toolErrors} ${t("errors")})`
                  : "-"}
            </Fact>
            <Fact label={t("tokens")}>{formatTokens(tokens)}</Fact>
            <Fact label={t("cost")}>{formatCost(cost)}</Fact>
            {active && (
              <Fact label={t("idle")}>
                {formatDuration(active.idleSeconds)}
              </Fact>
            )}
            {record && (
              <Fact label={t("outcome")}>{record.outcome ?? "-"}</Fact>
            )}
            {activity?.tool && (
              <Fact label={t("lastTool")} wide>
                {`${activity.tool.name} (${
                  t.has(toolStatusKey(activity.tool.status))
                    ? t(toolStatusKey(activity.tool.status))
                    : activity.tool.status
                })${activity.tool.detail ? `: ${activity.tool.detail}` : ""}`}
              </Fact>
            )}
            {activity?.text && (
              <Fact label={t("lastText")} wide>
                {activity.text}
              </Fact>
            )}
            {(active?.stuck ?? activity?.error ?? record?.error) && (
              <Fact label={t("problem")} wide>
                <Text
                  size="sm"
                  c={active?.stuck ? "orange" : "red"}
                  style={{ overflowWrap: "anywhere" }}
                >
                  {active?.stuck ?? activity?.error ?? record?.error}
                </Text>
              </Fact>
            )}
          </FactGrid>
        </DetailPanel>

        <Group gap="sm" wrap="wrap" data-testid="session-command">
          <Text size="xs" c="dimmed" fw={600}>
            {t("session")}
          </Text>
          {session ? (
            <>
              <Code>{`opencode --session ${session}`}</Code>
              <CopyButton value={`opencode --session ${session}`} />
            </>
          ) : (
            <Text size="sm" c="dimmed">
              {t("noSession")}
            </Text>
          )}
        </Group>

        <Tabs defaultValue="trace" keepMounted={false}>
          <Tabs.List aria-label={t("tabs")}>
            <Tabs.Tab value="trace">{t("trace")}</Tabs.Tab>
            <Tabs.Tab value="log">{t("log")}</Tabs.Tab>
            <Tabs.Tab value="usage">{t("usage")}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="trace" pt="md">
            <RunTrace run={id} active={Boolean(active)} />
          </Tabs.Panel>
          <Tabs.Panel value="log" pt="md">
            <RunLog run={id} />
          </Tabs.Panel>
          <Tabs.Panel value="usage" pt="md">
            <DetailPanel>
              <FactGrid>
                <Fact label={t("cost")}>{formatCost(cost)}</Fact>
                <Fact label={t("steps")}>
                  {activity?.steps ?? usage?.steps ?? "-"}
                </Fact>
                <Fact label={t("tokenInput")}>{tokens?.input ?? "-"}</Fact>
                <Fact label={t("tokenOutput")}>{tokens?.output ?? "-"}</Fact>
                <Fact label={t("tokenReasoning")}>
                  {tokens?.reasoning ?? "-"}
                </Fact>
                <Fact label={t("tokenCacheRead")}>
                  {tokens?.cacheRead ?? "-"}
                </Fact>
                <Fact label={t("tokenCacheWrite")}>
                  {tokens?.cacheWrite ?? "-"}
                </Fact>
              </FactGrid>
            </DetailPanel>
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </PageLayout>
  );
}

function RunResolved({
  id,
  activeList,
  runsList,
}: {
  id: string;
  activeList: RunHealth[];
  runsList: RunRecord[];
}) {
  const t = useTranslations("Runs");
  const live = activeList.find((run) => run.id === id);
  const record = runsList.find((run) => run.id === id);
  if (!live && !record) {
    return (
      <PageLayout
        breadcrumbs={<DetailBreadcrumbs section="runs" id={id} />}
        title={id}
      >
        <Empty>{t("notFound")}</Empty>
      </PageLayout>
    );
  }
  return <RunDetails id={id} active={live} record={record} />;
}

export function RunScreen() {
  const { id } = useParams<{ id: string }>();
  const active = useActiveRuns();
  const runs = useRuns({ limit: 500 });

  return (
    <QueryBoundary query={active}>
      {(activeList) => (
        <QueryBoundary query={runs}>
          {(runsList) => (
            <RunResolved id={id} activeList={activeList} runsList={runsList} />
          )}
        </QueryBoundary>
      )}
    </QueryBoundary>
  );
}
