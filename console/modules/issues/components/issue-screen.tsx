"use client";

import { Alert, Code, List, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { IssueView } from "opencode-factory/api";

import { formatCost, formatTime } from "@/lib/factory/format";
import { useIssue } from "@/lib/factory/queries";
import { buildTimeline, type TimelineItem } from "@/lib/factory/timeline";
import { ApprovalLine } from "@/modules/overview/components/approval-list";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { ReadOnlyNote } from "@/modules/ui/components/read-only-note";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import ui from "@/modules/ui/components/ui.module.css";

import classes from "./issues.module.css";

function TimelineEntry({ item }: { item: TimelineItem }) {
  const t = useTranslations("Issue");
  return (
    <li className={classes.entry}>
      <time dateTime={item.at}>{formatTime(item.at)}</time>
      <div className={classes.what}>
        {item.kind === "event" && (
          <>
            <span>
              {t("eventMove", {
                from: item.event.phase ?? "-",
                to: item.event.to ?? item.event.outcome ?? "-",
              })}
            </span>
            {item.event.reason && (
              <span className={ui.muted}>{item.event.reason}</span>
            )}
          </>
        )}
        {item.kind === "run" && (
          <>
            <StatusBadge status={item.run.result} />
            <IdLink href={`/runs/${item.run.id}`}>{item.run.id}</IdLink>
            <span className={ui.muted}>
              {`${item.run.phase} · ${formatCost(item.run.usage?.cost)}`}
            </span>
          </>
        )}
        {item.kind === "approval" && (
          <>
            <StatusBadge status={item.approval.status} />
            <span>
              {t("approvalFor", {
                to: item.approval.report.to ?? item.approval.report.outcome,
              })}
            </span>
          </>
        )}
      </div>
    </li>
  );
}

/** Splits a diff into lines tagged for colour. Lines stay plain text. */
export function diffLines(diff: string): { kind: string; text: string }[] {
  return diff
    .replace(/\n$/, "")
    .split("\n")
    .map((text) => ({
      text,
      kind: text.startsWith("diff --git")
        ? "file"
        : /^(\+\+\+|---|index )/.test(text)
          ? ""
          : text.startsWith("+")
            ? "add"
            : text.startsWith("-")
              ? "del"
              : text.startsWith("@@")
                ? "hunk"
                : "",
    }));
}

/** Text from an issue, a plan, or a diff is untrusted: it renders as plain text in a <pre>. */
function Preformatted({
  label,
  text,
  diff = false,
}: {
  label: string;
  text: string | undefined;
  diff?: boolean;
}) {
  const t = useTranslations("Issue");
  return (
    <Section title={label}>
      {!text ? (
        <Empty>{t("none")}</Empty>
      ) : diff ? (
        <pre className={`${classes.pre} ${classes.diff}`} tabIndex={0}>
          {diffLines(text).map((line, index) => (
            <span
              key={index}
              className={line.kind ? classes[line.kind] : undefined}
            >
              {line.text}
            </span>
          ))}
        </pre>
      ) : (
        <pre className={classes.pre} tabIndex={0}>
          {text}
        </pre>
      )}
    </Section>
  );
}

export function IssueDetails({ view }: { view: IssueView }) {
  const t = useTranslations("Issue");
  const timeline = buildTimeline(view);
  const pending = view.approvals.filter(
    (approval) => approval.status === "pending",
  );
  return (
    <>
      <PageTitle
        title={
          <>
            <span className={classes.id}>{view.id}</span> {view.issue?.title}
          </>
        }
        sub={
          <>
            {view.phase && <StatusBadge status={view.phase} />}
            {view.run && (
              <IdLink href={`/runs/${view.run.id}`}>{view.run.id}</IdLink>
            )}
            {view.epic && (
              <IdLink href={`/epics/${view.epic}`}>{view.epic}</IdLink>
            )}
          </>
        }
      />
      {view.problems.length > 0 && (
        <Alert color="red" title={t("problems")}>
          <List size="sm">
            {view.problems.map((problem) => (
              <List.Item key={problem}>{problem}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      {pending.length > 0 && (
        <Section title={t("approvals")} count={pending.length}>
          <ul className={ui.list}>
            {pending.map((approval) => (
              <ApprovalLine key={approval.id} approval={approval} />
            ))}
          </ul>
          <ReadOnlyNote />
        </Section>
      )}
      <Section title={t("timeline")} count={timeline.length}>
        {timeline.length === 0 ? (
          <Empty>{t("noTimeline")}</Empty>
        ) : (
          <ol className={classes.timeline}>
            {timeline.map((item, index) => (
              <TimelineEntry key={`${item.kind}-${index}`} item={item} />
            ))}
          </ol>
        )}
      </Section>
      <Preformatted label={t("plan")} text={view.plan} />
      <Preformatted label={t("diff")} text={view.diff} diff />
      {view.untracked.length > 0 && (
        <Section title={t("untracked")} count={view.untracked.length}>
          <Stack gap={4} align="flex-start">
            {view.untracked.map((name) => (
              <Code key={name}>{name}</Code>
            ))}
          </Stack>
        </Section>
      )}
    </>
  );
}

export function IssueScreen() {
  const { id } = useParams<{ id: string }>();
  const issue = useIssue(id);
  return (
    <QueryBoundary query={issue}>
      {(view) => <IssueDetails view={view} />}
    </QueryBoundary>
  );
}
