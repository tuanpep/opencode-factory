"use client";

import { Group, List, Select, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useQueryStates } from "nuqs";
import { useMemo } from "react";

import { epicOfIssue } from "@/lib/factory/epic";
import { useStream } from "@/lib/factory/live";
import { useEpics, useEvents } from "@/lib/factory/queries";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { IdLink } from "@/modules/ui/components/id-link";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import {
  useStatusLabel,
  VariantBadge,
} from "@/modules/ui/components/status-badge";

import {
  ACTORS,
  filterFeed,
  fromFactoryEvent,
  fromStreamEntry,
  KINDS,
  mergeFeed,
  type ActivityItem,
} from "../lib/feed";
import { activitySearchParams } from "../lib/search-params";

export const SEED_LIMIT = 200;

export function ActivityList({ items }: { items: readonly ActivityItem[] }) {
  const t = useTranslations("Activity");
  const history = useTranslations("Activity.history");
  const approver = useTranslations("Approver");
  const label = useStatusLabel();
  if (items.length === 0) return <Empty>{t("none")}</Empty>;
  return (
    <ListPanel>
      {items.map((item, index) => (
        <ListRow key={item.key} divider={index > 0}>
          <Group
            gap="md"
            wrap="nowrap"
            align="flex-start"
            data-activity={item.kind}
            data-actor={item.actor}
          >
            <Text size="xs" c="dimmed" w={96} style={{ flexShrink: 0 }}>
              <RelativeTime
                iso={new Date(item.at).toISOString()}
                span
                size="xs"
              />
            </Text>
            <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
              {/* Issue text, reasons, and run output are untrusted: values render as text. */}
              <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                {item.decision
                  ? history(item.decision.label)
                  : t(`item.${item.text.key}`, item.text.values)}
              </Text>
              {item.decision && (
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  {[
                    item.decision.phase && label(item.decision.phase),
                    item.decision.outcome &&
                      history("reportedOutcome", {
                        outcome: item.decision.outcome,
                      }),
                    item.decision.verdict &&
                      history(`verdict.${item.decision.verdict}`),
                    item.decision.evidence.length > 0 &&
                      history("evidence", {
                        reference: item.decision.evidence.join(", "),
                      }),
                    item.decisionReason,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              )}
              {!!item.findings?.length && (
                <>
                  <Text size="xs" c="dimmed">
                    {history(
                      item.reviewerRework
                        ? "reviewBlockingFindings"
                        : "blockingFindings",
                    )}
                  </Text>
                  <List size="sm" style={{ overflowWrap: "anywhere" }}>
                    {item.findings.map((finding, index) => (
                      <List.Item key={`${index}:${finding}`}>
                        {finding}
                      </List.Item>
                    ))}
                  </List>
                </>
              )}
              <Group gap="xs" wrap="wrap">
                <VariantBadge variant="neutral">
                  {t(`kind_${item.kind}`)}
                </VariantBadge>
                <VariantBadge variant="brand">
                  {t(`actor_${item.actor}`)}
                </VariantBadge>
                {item.channel && (
                  <VariantBadge variant="neutral">
                    {approver(`channel.label`, {
                      channel: approver(`channel.${item.channel}`),
                    })}
                  </VariantBadge>
                )}
                {item.issue && <IdLink href={item.href}>{item.issue}</IdLink>}
              </Group>
            </Stack>
          </Group>
        </ListRow>
      ))}
    </ListPanel>
  );
}

export function ActivityScreen() {
  const t = useTranslations("Activity");
  const [params, setParams] = useQueryStates(activitySearchParams);
  const events = useEvents({ limit: SEED_LIMIT });
  const epics = useEpics();
  const { events: stream } = useStream();

  const owner = useMemo(() => epicOfIssue(epics.data), [epics.data]);
  const items = useMemo(() => {
    const live = stream.flatMap((entry) => {
      const item = fromStreamEntry(entry);
      return item ? [item] : [];
    });
    return mergeFeed(live, (events.data ?? []).map(fromFactoryEvent));
  }, [stream, events.data]);
  const visible = useMemo(
    () => filterFeed(items, params, owner),
    [items, params, owner],
  );
  const needle = params.issue.trim();

  return (
    <PageLayout
      title={t("title")}
      actionRow={
        <Group gap="md" wrap="wrap" align="flex-end">
          <Select
            aria-label={t("filterKind")}
            placeholder={t("filterKind")}
            clearable
            w={160}
            value={params.kind || null}
            onChange={(value) => void setParams({ kind: value ?? "" })}
            data={KINDS.map((kind) => ({
              value: kind,
              label: t(`kind_${kind}`),
            }))}
          />
          <Select
            aria-label={t("filterActor")}
            placeholder={t("filterActor")}
            clearable
            w={150}
            value={params.actor || null}
            onChange={(value) => void setParams({ actor: value ?? "" })}
            data={ACTORS.map((actor) => ({
              value: actor,
              label: t(`actor_${actor}`),
            }))}
          />
          <Select
            aria-label={t("filterEpic")}
            placeholder={t("filterEpic")}
            clearable
            w={150}
            value={params.epic || null}
            onChange={(value) => void setParams({ epic: value ?? "" })}
            data={(epics.data ?? []).map((summary) => summary.state.epic)}
          />
          <FilterBar
            label={t("filterIssue")}
            placeholder={t("filterIssue")}
            value={params.issue}
            onChange={(value) => void setParams({ issue: value })}
            summary={
              needle ? t("filterIssueSummary", { query: needle }) : undefined
            }
            clearLabel={t("clearFilter")}
            onClear={() => void setParams({ issue: "" })}
          />
        </Group>
      }
    >
      <QueryBoundary query={events}>
        {() => <ActivityList items={visible} />}
      </QueryBoundary>
    </PageLayout>
  );
}
