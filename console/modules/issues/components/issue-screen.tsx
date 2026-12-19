"use client";

import {
  Alert,
  Box,
  Code,
  Divider,
  Group,
  List,
  Paper,
  ScrollArea,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { IssueView } from "opencode-factory/api";

import { formatCost, formatTime } from "@/lib/factory/format";
import { useIssue } from "@/lib/factory/queries";
import { buildTimeline, type TimelineItem } from "@/lib/factory/timeline";
import { ApprovalLine } from "@/modules/overview/components/approval-list";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageTitle, Section } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { ReadOnlyNote } from "@/modules/ui/components/read-only-note";
import { StatusBadge } from "@/modules/ui/components/status-badge";

function TimelineEntry({ item }: { item: TimelineItem }) {
  const t = useTranslations("Issue");
  return (
    <Group align="baseline" wrap="wrap" gap="md">
      <Text
        component="time"
        dateTime={item.at}
        size="sm"
        c="dimmed"
        ff="tabular-nums"
        miw={150}
      >
        {formatTime(item.at)}
      </Text>
      <Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
        {item.kind === "event" && (
          <>
            <Text span size="sm">
              {t("eventMove", {
                from: item.event.phase ?? "-",
                to: item.event.to ?? item.event.outcome ?? "-",
              })}
            </Text>
            {item.event.reason && (
              <Text span size="sm" c="dimmed">
                {item.event.reason}
              </Text>
            )}
          </>
        )}
        {item.kind === "run" && (
          <>
            <StatusBadge status={item.run.result} />
            <IdLink href={`/runs/${item.run.id}`}>{item.run.id}</IdLink>
            <Text span size="sm" c="dimmed">
              {`${item.run.phase} · ${formatCost(item.run.usage?.cost)}`}
            </Text>
          </>
        )}
        {item.kind === "approval" && (
          <>
            <StatusBadge status={item.approval.status} />
            <Text span size="sm">
              {t("approvalFor", {
                to: item.approval.report.to ?? item.approval.report.outcome,
              })}
            </Text>
          </>
        )}
      </Group>
    </Group>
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

const diffLineStyle: Record<string, { bg?: string; c?: string; fw?: number }> =
  {
    add: { bg: "var(--f-ok-soft)", c: "var(--f-ok)" },
    del: { bg: "var(--f-bad-soft)", c: "var(--f-bad)" },
    hunk: { bg: "var(--f-accent-soft)", c: "var(--f-accent)" },
    file: { bg: "var(--f-sunk)", c: "var(--f-fg)", fw: 700 },
  };

function DiffBlock({ text }: { text: string }) {
  return (
    <ScrollArea mah={720}>
      <Paper
        withBorder
        p={0}
        ff="monospace"
        fz={12}
        style={{ whiteSpace: "pre" }}
      >
        {diffLines(text).map((line, index) => {
          const tone = line.kind ? diffLineStyle[line.kind] : undefined;
          return (
            <Box
              key={index}
              component="span"
              display="block"
              px="md"
              py={2}
              bg={tone?.bg}
              c={tone?.c}
              fw={tone?.fw}
              style={{ minHeight: "1.55em" }}
            >
              {line.text}
            </Box>
          );
        })}
      </Paper>
    </ScrollArea>
  );
}

/** Text from an issue, a plan, or a diff is untrusted: it renders as plain text. */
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
        <DiffBlock text={text} />
      ) : (
        <ScrollArea mah={520}>
          <Code block tabIndex={0}>
            {text}
          </Code>
        </ScrollArea>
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
      <DetailBreadcrumbs section="issues" id={view.id} />
      <PageTitle
        title={
          <>
            <Text span ff="monospace" fz="0.85em" fw={600}>
              {view.id}
            </Text>{" "}
            {view.issue?.title}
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
        <Alert color="red" title={t("problems")} mb="md">
          <List size="sm">
            {view.problems.map((problem) => (
              <List.Item key={problem}>{problem}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      {pending.length > 0 && (
        <Section title={t("approvals")} count={pending.length}>
          <Stack
            gap="sm"
            component="ul"
            p={0}
            m={0}
            style={{ listStyle: "none" }}
          >
            {pending.map((approval) => (
              <ApprovalLine key={approval.id} approval={approval} />
            ))}
          </Stack>
          <ReadOnlyNote />
        </Section>
      )}
      <Section title={t("timeline")} count={timeline.length}>
        {timeline.length === 0 ? (
          <Empty>{t("noTimeline")}</Empty>
        ) : (
          <Paper
            withBorder
            shadow="xs"
            p={0}
            component="ol"
            style={{ listStyle: "none", margin: 0 }}
          >
            {timeline.map((item, index) => (
              <Box key={`${item.kind}-${index}`} component="li" p="sm">
                {index > 0 && <Divider mb="sm" />}
                <TimelineEntry item={item} />
              </Box>
            ))}
          </Paper>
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
