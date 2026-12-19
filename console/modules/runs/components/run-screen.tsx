"use client";

import { Code } from "@mantine/core";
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
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import {
  Empty,
  Loading,
  ErrorNotice,
} from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

import { activityStatus } from "./active-runs-table";
import { RunLog } from "./run-log";
import classes from "./runs.module.css";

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
    <div className={classes.fact} data-wide={wide || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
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
      <PageTitle
        title={
          <>
            <span className={classes.id}>{id}</span>
            <StatusBadge
              status={active ? activityStatus(active) : record?.result}
            />
          </>
        }
      />
      <dl className={classes.facts}>
        <Fact label={t("issue")}>
          {issue ? <IdLink href={`/issues/${issue}`}>{issue}</IdLink> : "-"}
        </Fact>
        <Fact label={t("phase")}>
          {<StatusBadge status={active?.phase ?? record?.phase} />}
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
        <Fact label={t("steps")}>{activity?.steps ?? usage?.steps ?? "-"}</Fact>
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
          <Fact
            label={t("lastTool")}
            wide
          >{`${activity.tool.name} (${activity.tool.status})${activity.tool.detail ? `: ${activity.tool.detail}` : ""}`}</Fact>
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
      </dl>

      <Section title={t("session")}>
        {session ? (
          <div className={classes.command}>
            <Code>{`opencode --session ${session}`}</Code>
            <CopyButton value={`opencode --session ${session}`} />
          </div>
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
