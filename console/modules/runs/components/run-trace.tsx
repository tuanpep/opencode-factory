"use client";

import { Box, Code, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { TraceSpan } from "opencode-factory/api";
import { useEffect, useMemo, useState } from "react";

import { formatCost, formatDuration } from "@/lib/factory/format";
import { FactoryError } from "@/lib/factory/client";
import { useRunTrace } from "@/lib/factory/queries";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { SPAN_TONE, VARIANT_COLOR } from "@/theme/status";

import { spanLook, traceLayout, type SpanLook } from "../lib/trace-layout";

const HATCH = (color: string) =>
  `repeating-linear-gradient(45deg, ${color} 0 4px, transparent 4px 8px)`;

const filled = (look: SpanLook) =>
  look === "step"
    ? "var(--mantine-color-gray-5)"
    : `var(--mantine-color-${VARIANT_COLOR[SPAN_TONE[look]]}-filled)`;

/** Bar paint per look: solid for work, hatched for waits. */
function barPaint(look: SpanLook): { background: string; border?: string } {
  const color = filled(look);
  if (look === "retry")
    return { background: HATCH(color), border: `1px solid ${color}` };
  if (look === "permission")
    return { background: HATCH(color), border: `2px solid ${color}` };
  return { background: color };
}

/** Row tint: errors read as danger, retries and permission waits as warning. */
function rowTint(look: SpanLook): string | undefined {
  if (look === "error")
    return `var(--mantine-color-${VARIANT_COLOR.danger}-light)`;
  if (look === "retry" || look === "permission")
    return `var(--mantine-color-${VARIANT_COLOR.warning}-light)`;
  return undefined;
}

function SpanDetail({ span }: { span: TraceSpan }) {
  const t = useTranslations("Runs");
  const text = (value: string | undefined) => (
    // Previews are untrusted: text in a <pre>, never HTML.
    <Code block style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {value}
    </Code>
  );
  return (
    <Box className="panel" p="sm" data-testid="span-detail">
      <Stack gap="xs">
        <Group gap="md" wrap="wrap">
          <Text fw={600} className="mono">
            {span.name}
          </Text>
          <Text size="xs" c="dimmed">
            {t(`spanKind_${span.kind}`)}
          </Text>
          <Text size="xs" c="dimmed" className="tnum">
            {formatDuration(
              span.durationMs === undefined
                ? undefined
                : span.durationMs / 1000,
            )}
          </Text>
          {span.cost !== undefined && (
            <Text size="xs" c="dimmed" className="tnum">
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
    </Box>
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
    <Box className="trace-grid" data-detail={span ? "" : undefined}>
      <Box className="panel" py={4} style={{ minWidth: 0 }}>
        <Stack gap={0} role="list" aria-label={t("trace")}>
          {layout.rows.map((row) => {
            const look = spanLook(row.span);
            const tint = rowTint(look);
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
                  style={{
                    display: "block",
                    width: "100%",
                    padding: "0 var(--mantine-spacing-sm)",
                    background:
                      selected === row.span.id
                        ? "var(--antd-color-fill-selected)"
                        : tint,
                  }}
                >
                  <Group gap="xs" wrap="nowrap" align="center" h={28}>
                    <Text
                      size="xs"
                      className="mono"
                      w={170}
                      pl={row.depth ? 12 : 0}
                      truncate
                      style={{ flexShrink: 0 }}
                    >
                      {row.span.name}
                    </Text>
                    <Box pos="relative" h={14} style={{ flex: 1 }}>
                      <Box
                        pos="absolute"
                        top={2}
                        bottom={2}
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
                          ...barPaint(look),
                        }}
                      />
                    </Box>
                    <Text
                      size="xs"
                      c="dimmed"
                      className="tnum"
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
            <Group
              gap="xs"
              wrap="nowrap"
              align="center"
              h={28}
              px="sm"
              data-testid="idle-tail"
            >
              <Text size="xs" c="dimmed" w={170} style={{ flexShrink: 0 }}>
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
                    background: `var(--mantine-color-${VARIANT_COLOR.warning}-filled)`,
                  }}
                />
              </Box>
              <Text size="xs" c="dimmed" className="tnum" w={56} ta="right">
                {formatDuration(layout.tail.ms / 1000)}
              </Text>
            </Group>
          )}
        </Stack>
      </Box>
      {span && <SpanDetail span={span} />}
    </Box>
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

  // The server answers 404 when it kept no trace for this run (an older run, or a runner without a session): not an error.
  if (query.error instanceof FactoryError && query.error.status === 404) {
    return (
      <Text size="sm" c="dimmed" data-testid="trace-missing">
        {t("traceMissing")}
      </Text>
    );
  }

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
