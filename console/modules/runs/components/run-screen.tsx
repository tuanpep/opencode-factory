"use client";

import { Code, Group, Stack, Tabs, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { RunActivity, RunHealth, RunRecord } from "opencode-factory/api";
import { useState } from "react";

import {
  formatCost,
  formatDuration,
  formatTime,
  formatTokens,
  secondsBetween,
} from "@/lib/factory/format";
import {
  useActiveRuns,
  useBoard,
  useRuns,
  useStats,
} from "@/lib/factory/queries";
import { runHealthStatus } from "@/lib/factory/status";
import { toolStatusKey } from "@/lib/factory/run-activity";
import { CopyButton } from "@/modules/ui/components/copy-button";
import { DetailPanel } from "@/modules/ui/components/detail-panel";
import { Fact, FactGrid, FactStrip } from "@/modules/ui/components/fact-grid";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { variantText } from "@/theme/status";

import { RunLog } from "./run-log";
import { RunSession } from "./run-session";
import { RunTrace } from "./run-trace";

export function RunDetails({
  id,
  active,
  record,
  issueTitle,
}: {
  id: string;
  active: RunHealth | undefined;
  record: RunRecord | undefined;
  issueTitle?: string | undefined;
}) {
  const t = useTranslations("Runs");
  const issue = active?.issue ?? record?.issue;
  // Activity can come from the host; only the primary run record can name this session.
  const recorded = active ? active.session : record?.session;
  const session =
    active?.primaryStartedAt !== null &&
    recorded &&
    /^ses_[A-Za-z0-9]{1,64}$/.test(recorded)
      ? recorded
      : undefined;
  const [tab, setTab] = useState<string | null>("trace");
  const view = tab === "session" && !session ? "trace" : tab;
  const activity: RunActivity | undefined = active?.activity;
  const usage = record?.usage;
  const cost = activity?.cost ?? usage?.cost;
  const tokens = activity?.tokens ?? usage?.tokens;

  const phaseStats = useStats("7d", "phase");
  const phase = active?.phase ?? record?.phase;
  const usual = (
    phaseStats.data?.by === "phase" ? phaseStats.data.groups : []
  ).find((group) => group.key === phase)?.durationSeconds.p50;
  const elapsed = active
    ? active.elapsedSeconds
    : secondsBetween(record?.startedAt, record?.endedAt);
  const steps = activity?.steps ?? usage?.steps;
  const tools = activity?.tools ?? usage?.tools;
  const toolErrors = activity?.toolErrors ?? usage?.toolErrors;
  const problem = active?.stuck ?? activity?.error ?? record?.error;

  return (
    <PageLayout
      breadcrumbs={<DetailBreadcrumbs section="runs" id={id} />}
      title={
        <Group gap="sm" wrap="nowrap">
          <Text span className="mono" fz="inherit" fw={600}>
            {id}
          </Text>
          <StatusBadge
            status={active ? runHealthStatus(active) : record?.result}
          />
        </Group>
      }
      sub={
        issue ? (
          <Stack gap={2}>
            <IdLink href={`/issues/${issue}`}>{issue}</IdLink>
            {issueTitle && (
              <Text
                size="sm"
                c="var(--mantine-color-text)"
                lineClamp={2}
                title={issueTitle}
                style={{ overflowWrap: "anywhere" }}
              >
                {issueTitle}
              </Text>
            )}
          </Stack>
        ) : undefined
      }
      titleAside={
        <Group gap="xs" wrap="nowrap" data-testid="session-command">
          {session ? (
            <>
              <Code>{`opencode --session ${session}`}</Code>
              <CopyButton value={`opencode --session ${session}`} />
            </>
          ) : (
            <Text size="xs" c="dimmed">
              {t("noSession")}
            </Text>
          )}
        </Group>
      }
    >
      <Stack gap="sm">
        <FactStrip>
          <Fact label={t("phase")}>
            <StatusBadge status={phase} />
          </Fact>
          <Fact label={t("startedAt")}>
            {formatTime(active?.startedAt ?? record?.startedAt)}
          </Fact>
          <Fact label={t("elapsed")}>
            {usual
              ? t("elapsedUsual", {
                  time: formatDuration(elapsed),
                  usual: formatDuration(usual),
                })
              : formatDuration(elapsed)}
          </Fact>
          {active && (
            <Fact label={t("idle")}>{formatDuration(active.idleSeconds)}</Fact>
          )}
          {record && <Fact label={t("outcome")}>{record.outcome ?? "-"}</Fact>}
          <Fact label={t("tokens")}>{formatTokens(tokens)}</Fact>
          <Fact label={t("cost")}>{formatCost(cost)}</Fact>
        </FactStrip>

        {view !== "session" &&
          (activity?.tool || activity?.text || problem) && (
            <Stack gap={2}>
              {activity?.tool && (
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  {t("lastTool")}:{" "}
                  {`${activity.tool.name} (${
                    t.has(toolStatusKey(activity.tool.status))
                      ? t(toolStatusKey(activity.tool.status))
                      : activity.tool.status
                  })${activity.tool.detail ? `: ${activity.tool.detail}` : ""}`}
                </Text>
              )}
              {activity?.text && (
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  {t("lastText")}: {activity.text}
                </Text>
              )}
              {problem && (
                <Text
                  size="xs"
                  c={
                    active?.stuck
                      ? variantText("warning")
                      : variantText("danger")
                  }
                  style={{ overflowWrap: "anywhere" }}
                >
                  {t("problem")}: {problem}
                </Text>
              )}
            </Stack>
          )}

        <Tabs value={view} onChange={setTab} keepMounted={false}>
          <Tabs.List aria-label={t("tabs")}>
            <Tabs.Tab value="trace">{t("trace")}</Tabs.Tab>
            <Tabs.Tab value="log">{t("log")}</Tabs.Tab>
            <Tabs.Tab value="usage">{t("usage")}</Tabs.Tab>
            {session && <Tabs.Tab value="session">{t("session")}</Tabs.Tab>}
            {steps !== undefined && (
              <Text
                size="xs"
                c="dimmed"
                ml="auto"
                pr="xs"
                className="tnum"
                data-testid="step-summary"
              >
                {t("stepSummary", {
                  steps,
                  tools: tools ?? 0,
                  errors: toolErrors ?? 0,
                })}
              </Text>
            )}
          </Tabs.List>
          <Tabs.Panel value="trace" pt="sm">
            <RunTrace run={id} active={Boolean(active)} />
          </Tabs.Panel>
          <Tabs.Panel value="log" pt="sm">
            <RunLog run={id} />
          </Tabs.Panel>
          <Tabs.Panel value="usage" pt="sm">
            <DetailPanel padding="sm">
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
          {session && (
            <Tabs.Panel value="session" pt="sm">
              <RunSession run={id} session={session} active={Boolean(active)} />
            </Tabs.Panel>
          )}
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
  const board = useBoard();
  const live = activeList.find((run) => run.id === id);
  const record = runsList.find((run) => run.id === id);
  if (live || record) {
    const issue = live?.issue ?? record?.issue;
    const card = Object.values(board.data?.columns ?? {})
      .flat()
      .find((card) => card.id === issue);
    return (
      <RunDetails
        id={id}
        active={live}
        record={record}
        issueTitle={card?.title}
      />
    );
  }

  // A held run can outlive the recent-runs window. Use only an exact board record match.
  return (
    <QueryBoundary query={board}>
      {({ columns }) => {
        const card = Object.values(columns)
          .flat()
          .find((card) => card.lastRun?.id === id);
        return card?.lastRun ? (
          <RunDetails
            id={id}
            active={undefined}
            record={card.lastRun}
            issueTitle={card.title}
          />
        ) : (
          <PageLayout
            breadcrumbs={<DetailBreadcrumbs section="runs" id={id} />}
            title={id}
          >
            <Empty>{t("notFound")}</Empty>
          </PageLayout>
        );
      }}
    </QueryBoundary>
  );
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
