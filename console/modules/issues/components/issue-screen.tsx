"use client";

import {
  Alert,
  Box,
  Code,
  Group,
  List,
  Paper,
  ScrollArea,
  Stack,
  Tabs,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useState } from "react";
import type { FactoryEvent, IssueView } from "opencode-factory/api";

import {
  eventDecision,
  isReviewerRework,
  moveDestination,
  moveFindings,
} from "@/lib/factory/event-decision";
import { formatCost } from "@/lib/factory/format";
import { useIssue } from "@/lib/factory/queries";
import { buildTimeline, type TimelineItem } from "@/lib/factory/timeline";
import { ApprovalLine } from "@/modules/ui/components/approval-line";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { TimelineList } from "@/modules/ui/components/timeline-list";
import { IdLink } from "@/modules/ui/components/id-link";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import { channelOf } from "@/modules/activity/lib/feed";
import {
  StatusBadge,
  useStatusLabel,
  VariantBadge,
} from "@/modules/ui/components/status-badge";

function HistoryEvent({ event }: { event: FactoryEvent }) {
  const t = useTranslations("Issue");
  const history = useTranslations("Activity.history");
  const label = useStatusLabel();
  const decision = eventDecision(event);
  const to = decision ? undefined : moveDestination(event);
  const findings = to ? moveFindings(event) : [];
  return (
    <Stack gap={2} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      <Text size="sm">
        {decision
          ? history(decision.label)
          : to
            ? event.phase
              ? t("eventMove", { from: label(event.phase), to: label(to) })
              : t("eventDestination", { to: label(to) })
            : (event.outcome ??
              event.station ??
              event.source ??
              t("eventRecorded"))}
      </Text>
      {decision && (
        <Text size="xs" c="dimmed">
          {[
            decision.phase && label(decision.phase),
            decision.outcome &&
              history("reportedOutcome", { outcome: decision.outcome }),
            decision.verdict && history(`verdict.${decision.verdict}`),
            decision.evidence.length > 0 &&
              history("evidence", { reference: decision.evidence.join(", ") }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      )}
      {event.reason && (
        <Text size="sm" c="dimmed">
          {event.reason}
        </Text>
      )}
      {findings.length > 0 && (
        <>
          <Text size="xs" c="dimmed">
            {history(
              isReviewerRework(event)
                ? "reviewBlockingFindings"
                : "blockingFindings",
            )}
          </Text>
          <List size="sm">
            {findings.map((finding, index) => (
              <List.Item key={`${index}:${finding}`}>{finding}</List.Item>
            ))}
          </List>
        </>
      )}
    </Stack>
  );
}

function TimelineEntry({ item }: { item: TimelineItem }) {
  const t = useTranslations("Issue");
  const approver = useTranslations("Approver");
  const label = useStatusLabel();
  const channel =
    item.kind === "approval"
      ? channelOf(item.approval.channel)
      : item.kind === "event"
        ? channelOf(item.event.channel)
        : undefined;
  return (
    <Group align="baseline" wrap="wrap" gap="md">
      <RelativeTime iso={item.at} size="sm" c="dimmed" miw={150} />
      <Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
        {item.kind === "event" && <HistoryEvent event={item.event} />}
        {item.kind === "run" && (
          <>
            <StatusBadge status={item.run.result} />
            <IdLink href={`/runs/${item.run.id}`}>{item.run.id}</IdLink>
            <Text span size="sm" c="dimmed">
              {`${label(item.run.phase)} · ${formatCost(item.run.usage?.cost)}`}
            </Text>
          </>
        )}
        {item.kind === "approval" && (
          <>
            <StatusBadge status={item.approval.status} />
            <Text span size="sm">
              {t("approvalFor", {
                to: label(
                  item.approval.report.to ??
                    item.approval.report.outcome ??
                    "-",
                ),
              })}
            </Text>
          </>
        )}
        {channel && (
          <VariantBadge variant="neutral">
            {approver("channel.label", {
              channel: approver(`channel.${channel}`),
            })}
          </VariantBadge>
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
    add: {
      bg: "var(--mantine-color-green-light)",
      c: "var(--mantine-color-green-text)",
    },
    del: {
      bg: "var(--mantine-color-red-light)",
      c: "var(--mantine-color-red-text)",
    },
    hunk: {
      bg: "var(--mantine-color-blue-light)",
      c: "var(--mantine-color-blue-text)",
    },
    file: {
      bg: "var(--antd-color-bg-inset)",
      c: "var(--mantine-color-text)",
      fw: 600,
    },
  };

function DiffBlock({ text }: { text: string }) {
  return (
    <ScrollArea overscrollBehavior="contain" mah={720}>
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
function PlanContent({ text }: { text: string | undefined }) {
  const t = useTranslations("Issue");
  if (!text) return <Empty>{t("none")}</Empty>;
  return (
    <ScrollArea overscrollBehavior="contain" mah={520}>
      <Code block tabIndex={0}>
        {text}
      </Code>
    </ScrollArea>
  );
}

function DiffContent({ text }: { text: string | undefined }) {
  const t = useTranslations("Issue");
  if (!text) return <Empty>{t("none")}</Empty>;
  return <DiffBlock text={text} />;
}

export function IssueDetails({ view }: { view: IssueView }) {
  const t = useTranslations("Issue");
  const timeline = buildTimeline(view);
  const pending = view.approvals.filter(
    (approval) => approval.status === "pending",
  );
  const hasPlan = Boolean(view.plan);
  const hasDiff = Boolean(view.diff);
  const [tab, setTab] = useState<string | null>("summary");
  return (
    <PageLayout
      breadcrumbs={<DetailBreadcrumbs section="issues" id={view.id} />}
      titleLines={2}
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
    >
      {view.problems.length > 0 && (
        <Alert color="red" title={t("problems")} mb="md">
          <List size="sm">
            {view.problems.map((problem) => (
              <List.Item key={problem}>{problem}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      <Tabs value={tab} onChange={setTab} aria-label={t("sections")}>
        <Tabs.List>
          <Tabs.Tab value="summary">{t("tabSummary")}</Tabs.Tab>
          {hasPlan && <Tabs.Tab value="plan">{t("tabPlan")}</Tabs.Tab>}
          {hasDiff && <Tabs.Tab value="diff">{t("tabDiff")}</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="summary" pt="md">
          <Stack gap="md">
            {pending.length > 0 && (
              <Section title={t("approvals")} count={pending.length}>
                <ListPanel>
                  {pending.map((approval, index) => (
                    <ListRow key={approval.id} divider={index > 0}>
                      <ApprovalLine approval={approval} />
                    </ListRow>
                  ))}
                </ListPanel>
              </Section>
            )}
            <Section title={t("timeline")} count={timeline.length}>
              {timeline.length === 0 ? (
                <Empty>{t("noTimeline")}</Empty>
              ) : (
                <TimelineList
                  items={timeline}
                  renderItem={(item) => (
                    <TimelineEntry item={item as TimelineItem} />
                  )}
                />
              )}
            </Section>
            {view.untracked.length > 0 && (
              <Section title={t("untracked")} count={view.untracked.length}>
                <Stack gap={4} align="flex-start">
                  {view.untracked.map((name) => (
                    <Code key={name}>{name}</Code>
                  ))}
                </Stack>
              </Section>
            )}
          </Stack>
        </Tabs.Panel>

        {hasPlan && (
          <Tabs.Panel value="plan" pt="md">
            <PlanContent text={view.plan} />
          </Tabs.Panel>
        )}

        {hasDiff && (
          <Tabs.Panel value="diff" pt="md">
            <DiffContent text={view.diff} />
          </Tabs.Panel>
        )}
      </Tabs>
    </PageLayout>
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
