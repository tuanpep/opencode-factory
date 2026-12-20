"use client";

import {
  Box,
  Code,
  Group,
  Paper,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import type { TraceSpan } from "opencode-factory/api";
import { useEffect, useMemo, useState } from "react";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { useRunTrace } from "@/lib/factory/queries";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";

import { spanLook, traceLayout, type SpanLook } from "../lib/trace-layout";

const HATCH = (color: string) =>
  `repeating-linear-gradient(45deg, ${color} 0 4px, transparent 4px 8px)`;

const LOOK_STYLE: Record<SpanLook, { background: string; border?: string }> = {
  step: { background: "var(--mantine-color-gray-5)" },
  tool: { background: "var(--mantine-color-blue-filled)" },
  error: { background: "var(--mantine-color-red-filled)" },
  retry: {
    background: HATCH("var(--mantine-color-orange-filled)"),
    border: "1px solid var(--mantine-color-orange-filled)",
  },
  permission: {
    background: HATCH("var(--mantine-color-red-filled)"),
    border: "2px solid var(--mantine-color-red-filled)",
  },
};

function SpanDetail({ span }: { span: TraceSpan }) {
  const t = useTranslations("Runs");
  const text = (value: string | undefined) => (
    // Previews are untrusted: text in a <pre>, never HTML.
    <Code block style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {value}
    </Code>
  );
  return (
    <Paper withBorder p="sm" radius="md" data-testid="span-detail">
      <Stack gap="xs">
        <Group gap="md" wrap="wrap">
          <Text fw={600} className="mono">
            {span.name}
          </Text>
          <Text size="xs" c="dimmed">
            {t(`spanKind_${span.kind}`)}
          </Text>
          <Text size="xs" c="dimmed" ff="tabular-nums">
            {formatDuration(
              span.durationMs === undefined
                ? undefined
                : span.durationMs / 1000,
            )}
          </Text>
          {span.cost !== undefined && (
            <Text size="xs" c="dimmed" ff="tabular-nums">
              {formatCost(span.cost)}
            </Text>
          )}
        </Group>
        {span.input && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed" fw={600}>
              {t("spanInput")}
            </Text>
            {text(span.input)}
          </Stack>
        )}
        {span.output && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed" fw={600}>
              {t("spanOutput")}
            </Text>
            {text(span.output)}
          </Stack>
        )}
        {!span.input && !span.output && (
          <Text size="sm" c="dimmed">
            {t("spanNoText")}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** The waterfall: one row per span on a shared time axis. Pure; `RunTrace` loads the data. */
export function TraceWaterfall({
  spans,
  active,
  now,
}: {
  spans: readonly TraceSpan[];
  active: boolean;
  now: number;
}) {
  const t = useTranslations("Runs");
  const [selected, setSelected] = useState<string | undefined>();
  const layout = useMemo(
    () => traceLayout(spans, { now, active }),
    [spans, now, active],
  );
  const span = spans.find((item) => item.id === selected);

  if (layout.rows.length === 0) return <Empty>{t("traceEmpty")}</Empty>;
  return (
    <Stack gap="sm">
      <Stack gap={2} role="list" aria-label={t("trace")}>
        {layout.rows.map((row) => {
          const look = spanLook(row.span);
          const style = LOOK_STYLE[look];
          const label = t("spanLabel", {
            name: row.span.name,
            kind: t(`spanKind_${row.span.kind}`),
            status: t(`spanStatus_${row.span.status}`),
            duration: formatDuration(
              row.span.durationMs === undefined
                ? undefined
                : row.span.durationMs / 1000,
            ),
          });
          return (
            <Box key={row.span.id} role="listitem">
              <UnstyledButton
                onClick={() =>
                  setSelected((current) =>
                    current === row.span.id ? undefined : row.span.id,
                  )
                }
                aria-pressed={selected === row.span.id}
                aria-label={label}
                data-span={row.span.id}
                data-look={look}
                style={{ display: "block", width: "100%" }}
              >
                <Group gap="xs" wrap="nowrap" align="center">
                  <Text
                    size="xs"
                    className="mono"
                    w={150}
                    pl={row.depth ? 12 : 0}
                    truncate
                    style={{ flexShrink: 0 }}
                  >
                    {row.span.name}
                  </Text>
                  <Box
                    pos="relative"
                    h={14}
                    style={{
                      flex: 1,
                      background: "var(--mantine-color-default-hover)",
                      borderRadius: 3,
                    }}
                  >
                    <Box
                      pos="absolute"
                      top={1}
                      bottom={1}
                      data-bar
                      className={
                        row.open && active ? "status-pulse" : undefined
                      }
                      style={{
                        left: `${row.left}%`,
                        width: `${row.width}%`,
                        borderRadius: 2,
                        outline:
                          selected === row.span.id
                            ? "2px solid var(--mantine-color-text)"
                            : undefined,
                        ...style,
                      }}
                    />
                  </Box>
                  <Text
                    size="xs"
                    c="dimmed"
                    ff="tabular-nums"
                    w={56}
                    ta="right"
                    style={{ flexShrink: 0 }}
                  >
                    {formatDuration(
                      row.span.durationMs === undefined
                        ? undefined
                        : row.span.durationMs / 1000,
                    )}
                  </Text>
                </Group>
              </UnstyledButton>
            </Box>
          );
        })}
        {layout.tail && (
          <Group gap="xs" wrap="nowrap" align="center" data-testid="idle-tail">
            <Text size="xs" c="dimmed" w={150} style={{ flexShrink: 0 }}>
              {t("idleTail")}
            </Text>
            <Box
              pos="relative"
              h={14}
              style={{
                flex: 1,
                background: "var(--mantine-color-default-hover)",
                borderRadius: 3,
              }}
            >
              <Box
                pos="absolute"
                top={6}
                h={2}
                style={{
                  left: `${layout.tail.left}%`,
                  width: `${layout.tail.width}%`,
                  background: "var(--mantine-color-orange-filled)",
                }}
              />
            </Box>
            <Text size="xs" c="dimmed" ff="tabular-nums" w={56} ta="right">
              {formatDuration(layout.tail.ms / 1000)}
            </Text>
          </Group>
        )}
      </Stack>
      {span && <SpanDetail span={span} />}
    </Stack>
  );
}

/** The trace of one run. An active run refetches while it grows, and the idle tail runs to the current time. */
export function RunTrace({
  run,
  active,
  pollMs,
}: {
  run: string;
  active: boolean;
  /** Test hook: refetch interval for an active run. */
  pollMs?: number;
}) {
  const t = useTranslations("Runs");
  const query = useRunTrace(run, active, pollMs);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <QueryBoundary query={query}>
      {(trace) => (
        <Stack gap="xs">
          {trace.truncated && (
            <Text size="xs" c="dimmed">
              {t("traceTruncated", {
                shown: trace.spans.length,
                total: trace.total,
              })}
            </Text>
          )}
          <TraceWaterfall spans={trace.spans} active={active} now={now} />
        </Stack>
      )}
    </QueryBoundary>
  );
}
