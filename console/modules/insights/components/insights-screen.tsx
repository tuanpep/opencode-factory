"use client";

import { AreaChart, BarChart } from "@mantine/charts";
import {
  Anchor,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { useStats } from "@/lib/factory/queries";
import { OUTCOME_COLOR } from "@/theme/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { useStatusLabel } from "@/modules/ui/components/status-badge";
import {
  UrlTimeRange,
  useStatsRange,
} from "@/modules/ui/components/time-range";

import {
  costMatrix,
  dayRows,
  durationRows,
  gateRows,
  isEmptyRange,
  outcomeRows,
  percent,
  phaseGroups,
  toolRows,
} from "../lib/insights";
import type { StatsResponse } from "opencode-factory/api";

function Panel({
  title,
  link,
  children,
  id,
}: {
  title: string;
  link?: { href: string; label: string } | undefined;
  children: ReactNode;
  id: string;
}) {
  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      data-panel={id}
      component="section"
      aria-label={title}
    >
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Title order={2} size="sm" fw={600}>
            {title}
          </Title>
          {link && (
            <Anchor component={Link} href={link.href} size="xs">
              {link.label}
            </Anchor>
          )}
        </Group>
        {children}
      </Stack>
    </Paper>
  );
}

function Figure({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="lg" fw={600} className="tnum" data-figure={testId}>
        {value}
      </Text>
    </Stack>
  );
}

const seconds = (value: number | null) =>
  value === null ? "-" : formatDuration(value);

/** Cost and tokens by day, then cost by phase. The API groups by one thing at a time, so the split is a second view. */
function CostPanel({
  byDay,
  byPhase,
}: {
  byDay: StatsResponse;
  byPhase: StatsResponse;
}) {
  const t = useTranslations("Insights");
  const label = useStatusLabel();
  const rows = dayRows(byDay);
  return (
    <Panel
      id="cost"
      title={t("cost.title")}
      link={{ href: "/runs?view=table", label: t("link.runs") }}
    >
      <Group gap="xl">
        <Figure
          label={t("cost.total")}
          value={formatCost(byDay.total.cost)}
          testId="cost-total"
        />
        <Figure
          label={t("cost.tokens")}
          value={(
            byDay.total.tokens.input +
            byDay.total.tokens.output +
            byDay.total.tokens.reasoning
          ).toLocaleString()}
          testId="tokens-total"
        />
      </Group>
      <BarChart
        h={200}
        data={rows}
        dataKey="day"
        series={[{ name: "cost", label: t("cost.series"), color: "blue.6" }]}
        valueFormatter={(value) => formatCost(value)}
        tickLine="y"
      />
      <AreaChart
        h={140}
        data={rows}
        dataKey="day"
        series={[{ name: "tokens", label: t("cost.tokens"), color: "grape.6" }]}
        curveType="monotone"
        withDots={false}
      />
      <CostMatrix stats={byDay} />
      <List size="sm" spacing={2} data-testid="cost-by-phase">
        {phaseGroups(byPhase).map((group) => (
          <List.Item key={group.key}>
            <Anchor
              component={Link}
              href={`/runs?view=table&phase=${encodeURIComponent(group.key)}`}
              size="sm"
            >
              {label(group.key)}
            </Anchor>
            {": "}
            {formatCost(group.cost)}
          </List.Item>
        ))}
      </List>
    </Panel>
  );
}

const PHASE_SHADE = ["gray", "cyan", "blue", "violet", "teal", "green"];

/** Cost per day, stacked by phase. */
function CostMatrix({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const label = useStatusLabel();
  const { phases, rows } = costMatrix(stats);
  if (phases.length === 0) return null;
  return (
    <Stack gap={4} data-testid="cost-matrix">
      <Text size="xs" c="dimmed" fw={600}>
        {t("cost.byPhase")}
      </Text>
      <BarChart
        h={200}
        data={rows}
        dataKey="day"
        type="stacked"
        withLegend
        series={phases.map((phase, index) => ({
          name: phase,
          label: label(phase),
          color: `${PHASE_SHADE[index % PHASE_SHADE.length]}.6`,
        }))}
        valueFormatter={(value) => formatCost(value)}
        tickLine="y"
      />
    </Stack>
  );
}

function OutcomesPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const label = useStatusLabel();
  const rows = outcomeRows(stats).map((row) => ({
    ...row,
    phase: label(row.phase),
  }));
  const names = [
    "passed",
    "failed",
    "noOutcome",
    "transient",
    "interrupted",
  ] as const;
  return (
    <Panel
      id="outcomes"
      title={t("outcomes.title")}
      link={{ href: "/runs?view=table", label: t("link.runs") }}
    >
      <BarChart
        h={220}
        data={rows}
        dataKey="phase"
        type="stacked"
        withLegend
        series={names.map((name) => ({
          name,
          label: t(`outcomes.${name}`),
          color: `${OUTCOME_COLOR[name]}.6`,
        }))}
      />
      <Group gap="md" wrap="wrap" data-testid="outcome-links">
        {phaseGroups(stats).map((group) => (
          <Anchor
            key={group.key}
            component={Link}
            href={`/runs?view=table&phase=${encodeURIComponent(group.key)}`}
            size="xs"
          >
            {t("outcomes.runsIn", {
              phase: label(group.key),
              count: group.runs.total,
            })}
          </Anchor>
        ))}
      </Group>
    </Panel>
  );
}

function DurationPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const label = useStatusLabel();
  const rows = durationRows(stats).map((row) => ({
    ...row,
    phase: label(row.phase),
  }));
  return (
    <Panel
      id="durations"
      title={t("durations.title")}
      link={{ href: "/runs", label: t("link.timeline") }}
    >
      <Group gap="xl">
        <Figure
          label="p50"
          value={seconds(stats.total.durationSeconds.p50)}
          testId="duration-p50"
        />
        <Figure
          label="p90"
          value={seconds(stats.total.durationSeconds.p90)}
          testId="duration-p90"
        />
      </Group>
      <BarChart
        h={200}
        data={rows}
        dataKey="phase"
        withLegend
        series={[
          { name: "p50", label: "p50", color: "blue.3" },
          { name: "p90", label: "p90", color: "blue.6" },
        ]}
        valueFormatter={(value) => t("durations.minutes", { value })}
      />
    </Panel>
  );
}

function AttemptsPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const { attempts, rework } = stats;
  return (
    <Panel
      id="attempts"
      title={t("attempts.title")}
      link={{ href: "/flow", label: t("link.flow") }}
    >
      <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="sm">
        <Figure
          label={t("attempts.mean")}
          value={attempts.mean.toFixed(2)}
          testId="attempts-mean"
        />
        <Figure
          label={t("attempts.max")}
          value={String(attempts.max)}
          testId="attempts-max"
        />
        <Figure
          label={t("attempts.rework")}
          value={percent(rework.rate)}
          testId="rework-rate"
        />
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {t("attempts.reworkDetail", {
          count: rework.count,
          reviews: rework.reviews,
        })}
      </Text>
      {attempts.top.length > 0 && (
        <Stack gap={2} data-testid="top-attempts">
          <Text size="xs" c="dimmed" fw={600}>
            {t("attempts.top")}
          </Text>
          {attempts.top.map((item) => (
            <Group key={item.issue} gap="xs">
              <IdLink href={`/issues/${item.issue}`}>{item.issue}</IdLink>
              <Text size="xs" c="dimmed">
                {t("attempts.count", { count: item.attempts })}
              </Text>
            </Group>
          ))}
        </Stack>
      )}
      {rework.issues.length > 0 && (
        <Group gap="xs" wrap="wrap" data-testid="rework-issues">
          <Text size="xs" c="dimmed" fw={600}>
            {t("attempts.reworked")}
          </Text>
          {rework.issues.map((issue) => (
            <IdLink key={issue} href={`/issues/${issue}`}>
              {issue}
            </IdLink>
          ))}
        </Group>
      )}
    </Panel>
  );
}

function QualificationPanel({
  counts,
}: {
  counts: NonNullable<StatsResponse["qualification"]>;
}) {
  const t = useTranslations("Insights");
  const outcomes = ["qualified", "needsRework", "unverified"] as const;
  return (
    <Panel id="qualification" title={t("qualification.title")}>
      <Text size="xs" c="dimmed">
        {t("qualification.scope")}
      </Text>
      <Group gap="xl" wrap="wrap">
        {outcomes.map((key) => (
          <Figure
            key={key}
            label={t(`qualification.${key}`)}
            value={t("qualification.count", { count: counts[key] })}
            testId={`qualification-${key}`}
          />
        ))}
      </Group>
      <Text size="xs" c="dimmed">
        {t("qualification.blockedDetail", { blocked: counts.blocked })}
      </Text>
    </Panel>
  );
}

function RecoveryPanel({
  recovery,
}: {
  recovery: NonNullable<StatsResponse["recovery"]>;
}) {
  const t = useTranslations("Insights.recovery");
  return (
    <Panel id="recovery" title={t("title")}>
      <Text size="xs" c="dimmed">
        {t("scope")}
      </Text>
      {recovery.byCause.length > 0 && (
        <List size="sm" spacing="xs">
          {recovery.byCause.map(({ cause, unresolved, recoverySeconds }) => (
            <List.Item key={cause}>
              {t("counts", {
                cause: t(`names.${cause}`),
                recovered: recoverySeconds.count,
                unresolved,
              })}
              {recoverySeconds.count > 0 && (
                <Text size="xs" c="dimmed">
                  {t("timing", {
                    total: seconds(recoverySeconds.totalSeconds),
                    p50: seconds(recoverySeconds.p50),
                    p90: seconds(recoverySeconds.p90),
                  })}
                </Text>
              )}
            </List.Item>
          ))}
        </List>
      )}
      {recovery.incompleteRuns > 0 && (
        <Text size="sm">
          {t("incomplete", { count: recovery.incompleteRuns })}
        </Text>
      )}
    </Panel>
  );
}

function LeadPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const { leadTime, humanWait } = stats;
  return (
    <Panel
      id="lead"
      title={t("lead.title")}
      link={{ href: "/activity?kind=approval", label: t("link.approvals") }}
    >
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <Figure
          label={t("lead.leadP50")}
          value={seconds(leadTime.p50)}
          testId="lead-p50"
        />
        <Figure
          label={t("lead.leadP90")}
          value={seconds(leadTime.p90)}
          testId="lead-p90"
        />
        <Figure
          label={t("lead.waitP50")}
          value={seconds(humanWait.p50)}
          testId="wait-p50"
        />
        <Figure
          label={t("lead.waitTotal")}
          value={formatDuration(humanWait.totalSeconds)}
          testId="wait-total"
        />
      </SimpleGrid>
      {humanWait.pending > 0 && (
        <Anchor
          component={Link}
          href="/"
          size="sm"
          data-testid="pending-approvals"
        >
          {t("lead.pending", { count: humanWait.pending })}
        </Anchor>
      )}
    </Panel>
  );
}

function GatesPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const rows = gateRows(stats).map((row) => ({
    ...row,
    name: t(`gates.names.${row.gate}`),
  }));
  return (
    <Panel
      id="gates"
      title={t("gates.title")}
      link={{ href: "/activity?kind=approval", label: t("link.approvals") }}
    >
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed" data-testid="gates-empty">
          {t("gates.empty")}
        </Text>
      ) : (
        <>
          <BarChart
            h={180}
            data={rows}
            dataKey="name"
            withLegend
            series={[
              { name: "p50", label: "p50", color: "blue.3" },
              { name: "p90", label: "p90", color: "blue.6" },
            ]}
            valueFormatter={(value) => t("durations.minutes", { value })}
          />
          <List size="sm" spacing={2} data-testid="gate-waits">
            {stats.gateWait
              .filter((item) => item.count > 0)
              .map((item) => (
                <List.Item key={item.gate} data-gate={item.gate}>
                  {t("gates.line", {
                    gate: t(`gates.names.${item.gate}`),
                    count: item.count,
                    p50: seconds(item.p50),
                    p90: seconds(item.p90),
                  })}
                </List.Item>
              ))}
          </List>
        </>
      )}
    </Panel>
  );
}

function ToolsPanel({ stats }: { stats: StatsResponse }) {
  const t = useTranslations("Insights");
  const label = useStatusLabel();
  const rows = toolRows(stats).map((row) => ({
    ...row,
    phase: label(row.phase),
  }));
  return (
    <Panel
      id="tools"
      title={t("tools.title")}
      link={{ href: "/runs?view=table", label: t("link.runs") }}
    >
      <Figure
        label={t("tools.rate")}
        value={percent(stats.total.tools.rate)}
        testId="tool-rate"
      />
      <BarChart
        h={180}
        data={rows}
        dataKey="phase"
        series={[
          {
            name: "rate",
            label: t("tools.rate"),
            color: `${OUTCOME_COLOR.failed}.6`,
          },
        ]}
        valueFormatter={(value) => `${value}%`}
      />
      <List size="sm" spacing={2} data-testid="tool-errors">
        {rows.map((row) => (
          <List.Item key={row.phase}>
            {t("tools.line", {
              phase: row.phase,
              errors: row.errors,
              calls: row.calls,
            })}
          </List.Item>
        ))}
      </List>
    </Panel>
  );
}

export function InsightsPanels({
  byPhase,
  byDay,
}: {
  byPhase: StatsResponse;
  byDay: StatsResponse;
}) {
  const t = useTranslations("Insights");
  const proof = byPhase.qualification && (
    <QualificationPanel counts={byPhase.qualification} />
  );
  const recovery = byPhase.recovery && (
    <RecoveryPanel recovery={byPhase.recovery} />
  );
  if (isEmptyRange(byPhase)) {
    const empty = <Empty>{t("empty")}</Empty>;
    if (!proof && !recovery) return empty;
    return (
      <Stack gap="md">
        {proof}
        {recovery}
        {empty}
      </Stack>
    );
  }
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
      <CostPanel byDay={byDay} byPhase={byPhase} />
      <OutcomesPanel stats={byPhase} />
      <DurationPanel stats={byPhase} />
      <AttemptsPanel stats={byPhase} />
      {recovery}
      <LeadPanel stats={byPhase} />
      <GatesPanel stats={byPhase} />
      <ToolsPanel stats={byPhase} />
      {proof}
    </SimpleGrid>
  );
}

export function InsightsScreen() {
  const t = useTranslations("Insights");
  const [range] = useStatsRange();
  const byPhase = useStats(range, "phase");
  const byDay = useStats(range, "day");
  return (
    <PageLayout title={t("title")} titleAside={<UrlTimeRange />}>
      <QueryBoundary query={byPhase}>
        {(phase) => (
          <QueryBoundary query={byDay}>
            {(day) => <InsightsPanels byPhase={phase} byDay={day} />}
          </QueryBoundary>
        )}
      </QueryBoundary>
    </PageLayout>
  );
}
