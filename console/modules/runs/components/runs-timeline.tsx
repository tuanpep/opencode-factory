"use client";

import { Anchor, Box, Group, Text } from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { formatDuration } from "@/lib/factory/format";
import { STATUS_STYLE } from "@/theme/status";
import { Empty } from "@/modules/ui/components/query-boundary";
import { useStatusLabel } from "@/modules/ui/components/status-badge";

import { barPosition, timelineRows, type TimelineRun } from "../lib/timeline";

const TICKS = 5;

function barStyle(run: TimelineRun): React.CSSProperties {
  const color = `var(--mantine-color-${STATUS_STYLE[run.status].color}-filled)`;
  if (run.transient)
    return {
      background: `repeating-linear-gradient(45deg, ${color} 0 4px, transparent 4px 8px)`,
      border: `1px solid ${color}`,
    };
  if (run.interrupted)
    return {
      background: "transparent",
      border: `2px dashed ${color}`,
    };
  return { background: color };
}

/** Runs on a time axis. Gaps between bars in a row are time nothing ran there. Each bar opens its run. */
export function RunsTimeline({
  runs,
  from,
  to,
  group,
}: {
  runs: readonly TimelineRun[];
  from: number;
  to: number;
  group: "slot" | "epic";
}) {
  const t = useTranslations("Runs");
  const locale = useLocale();
  const label = useStatusLabel();
  if (runs.length === 0) return <Empty flush>{t("timelineEmpty")}</Empty>;

  const rows = timelineRows(runs, group);
  const span = to - from;
  const ticks = Array.from({ length: TICKS }, (_, index) => {
    const at = from + (span * index) / (TICKS - 1);
    const date = new Date(at);
    return {
      pct: (index / (TICKS - 1)) * 100,
      text:
        span > 86_400_000
          ? date.toLocaleDateString(locale, { month: "short", day: "numeric" })
          : date.toLocaleTimeString(locale, {
              hour: "2-digit",
              minute: "2-digit",
            }),
    };
  });

  return (
    <Box data-testid="runs-timeline">
      <Group gap="xs" wrap="nowrap" align="flex-end" mb={2}>
        <Box w={64} style={{ flexShrink: 0 }} />
        <Box pos="relative" h={16} style={{ flex: 1 }}>
          {ticks.map((tick, index) => (
            <Text
              key={index}
              size="xs"
              c="dimmed"
              pos="absolute"
              style={{
                left: `${tick.pct}%`,
                transform:
                  index === 0
                    ? undefined
                    : index === TICKS - 1
                      ? "translateX(-100%)"
                      : "translateX(-50%)",
              }}
            >
              {tick.text}
            </Text>
          ))}
        </Box>
      </Group>
      {rows.map((row) => (
        <Group
          key={row.key}
          gap="xs"
          wrap="nowrap"
          align="center"
          data-row={row.key}
          mb={4}
        >
          <Text
            size="xs"
            className="mono"
            w={64}
            truncate
            style={{ flexShrink: 0 }}
          >
            {row.label?.kind === "slot"
              ? t("slot", { slot: row.label.slot })
              : row.label?.kind === "epic"
                ? row.label.epic || t("noEpic")
                : ""}
          </Text>
          <Box
            pos="relative"
            h={22}
            style={{
              flex: 1,
              background: "var(--mantine-color-default-hover)",
              borderRadius: 3,
            }}
          >
            {row.runs.map((run) => {
              const { left, width } = barPosition(run, from, to);
              return (
                <Anchor
                  key={run.id}
                  component={Link}
                  href={`/runs/${encodeURIComponent(run.id)}`}
                  aria-label={t("barLabel", {
                    issue: run.issue,
                    phase: run.phase,
                    status: label(run.status),
                    duration: formatDuration((run.endMs - run.startMs) / 1000),
                  })}
                  title={`${run.issue} ${run.phase}`}
                  data-run={run.id}
                  data-status={run.status}
                  data-transient={run.transient || undefined}
                  data-interrupted={run.interrupted || undefined}
                  className={run.active ? "status-pulse" : undefined}
                  style={{
                    position: "absolute",
                    top: 2,
                    bottom: 2,
                    left: `${left}%`,
                    width: `${width}%`,
                    borderRadius: 3,
                    ...barStyle(run),
                  }}
                />
              );
            })}
          </Box>
        </Group>
      ))}
    </Box>
  );
}
