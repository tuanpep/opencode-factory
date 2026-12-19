"use client";

import { Code, Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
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
import { CopyButton } from "@/modules/ui/components/copy-button";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import {
  Empty,
  Loading,
  ErrorNotice,
} from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

import { activityStatus } from "./active-runs-table";
import { RunLog } from "./run-log";

function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Stack gap={2} style={{ gridColumn: wide ? "1 / -1" : undefined }}>
      <Text size="xs" tt="uppercase" c="dimmed" fw={600} lts="0.05em">
        {label}
      </Text>
      <Text
        component="div"
        size="sm"
        ff="tabular-nums"
        style={{ overflowWrap: "anywhere" }}
      >
        {children}
      </Text>
    </Stack>
  );
}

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
    <>
      <DetailBreadcrumbs section="runs" id={id} />
      <PageTitle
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
      />
      <Paper withBorder shadow="xs" p="md" mb="xl">
        <SimpleGrid cols={{ base: 1, xs: 2, sm: 3, md: 4 }} spacing="lg">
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
            <Fact label={t("idle")}>{formatDuration(active.idleSeconds)}</Fact>
          )}
          {record && <Fact label={t("outcome")}>{record.outcome ?? "-"}</Fact>}
          {activity?.tool && (
            <Fact label={t("lastTool")} wide>
              {`${activity.tool.name} (${activity.tool.status})${activity.tool.detail ? `: ${activity.tool.detail}` : ""}`}
            </Fact>
          )}
          {activity?.text && (
            <Fact label={t("lastText")} wide>
              {activity.text}
            </Fact>
          )}
          {(active?.stuck ?? activity?.error ?? record?.error) && (
            <Fact label={t("problem")} wide>
              {active?.stuck ?? activity?.error ?? record?.error}
            </Fact>
          )}
        </SimpleGrid>
      </Paper>

      <Section title={t("session")}>
        {session ? (
          <Group gap="sm" wrap="wrap">
            <Code>{`opencode --session ${session}`}</Code>
            <CopyButton value={`opencode --session ${session}`} />
          </Group>
        ) : (
          <Empty>{t("noSession")}</Empty>
        )}
      </Section>

      <Section title={t("log")}>
        <RunLog run={id} />
      </Section>
    </>
  );
}

export function RunScreen() {
  const t = useTranslations("Runs");
  const { id } = useParams<{ id: string }>();
  const active = useActiveRuns();
  const runs = useRuns({ limit: 500 });

  if (active.isPending || runs.isPending) return <Loading />;
  const error = active.error ?? runs.error;
  const live = active.data?.find((run) => run.id === id);
  const record = runs.data?.find((run) => run.id === id);
  if (!live && !record) {
    if (error)
      return (
        <ErrorNotice error={error} onRetry={() => void active.refetch()} />
      );
    return (
      <>
        <PageTitle title={id} />
        <Empty>{t("notFound")}</Empty>
      </>
    );
  }
  return <RunDetails id={id} active={live} record={record} />;
}
