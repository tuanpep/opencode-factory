"use client";

import { Box, Group, Progress, Stack, Text, Tooltip } from "@mantine/core";
import { useTranslations } from "next-intl";

import { PHASE_COLUMNS } from "@/lib/factory/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import {
  StatusBadge,
  useStatusLabel,
} from "@/modules/ui/components/status-badge";
import { BUCKET_COLOR, STATUS_STYLE } from "@/theme/status";

import type { EpicProgress } from "../lib/progress";

const BUCKETS = ["landed", "building", "held", "dropped"] as const;
const LEGEND = ["building", "held", "waiting", "dropped"] as const;

/** Six steps, intake to done: past steps filled, the current one marked and named. */
export function PhaseSteps({ phase, step }: { phase: string; step: number }) {
  const t = useTranslations("Now.progress");
  const label = useStatusLabel();
  const brand = STATUS_STYLE.running.color;
  return (
    <Group
      gap={6}
      wrap="nowrap"
      role="img"
      aria-label={
        step < 0
          ? label(phase)
          : t("step", {
              step: step + 1,
              total: PHASE_COLUMNS.length,
              phase: label(phase),
            })
      }
      data-testid="phase-steps"
      data-step={step}
    >
      <Group gap={2} wrap="nowrap" aria-hidden>
        {PHASE_COLUMNS.map((column, index) => (
          <Tooltip key={column} label={label(column)} withinPortal>
            <Box
              w={index === step ? 16 : 8}
              h={5}
              style={{
                borderRadius: 3,
                background:
                  index < step
                    ? `var(--mantine-color-${brand}-light-color)`
                    : index === step
                      ? `var(--mantine-color-${brand}-filled)`
                      : "var(--mantine-color-default-border)",
                opacity: index < step ? 0.55 : 1,
              }}
            />
          </Tooltip>
        ))}
      </Group>
      <Text size="xs" fw={600} c={step < 0 ? "dimmed" : undefined}>
        {label(phase)}
      </Text>
    </Group>
  );
}

function EpicBlock({ progress }: { progress: EpicProgress }) {
  const t = useTranslations("Now.progress");
  const percent = (count: number) =>
    progress.total > 0 ? (count / progress.total) * 100 : 0;
  const buckets = BUCKETS.filter((bucket) => progress[bucket] > 0);
  const legend = LEGEND.filter((bucket) => progress[bucket] > 0);
  return (
    <Stack
      gap={4}
      px="md"
      py="sm"
      data-testid="progress-epic"
      data-epic={progress.epic}
    >
      <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Group gap="xs" wrap="wrap">
            <IdLink href={`/epics/${progress.epic}`}>{progress.epic}</IdLink>
            {progress.stopped && <StatusBadge status="stopped" />}
          </Group>
          <Text
            size="sm"
            title={progress.title}
            lineClamp={2}
            style={{ overflowWrap: "anywhere" }}
          >
            {progress.title}
          </Text>
        </Stack>
        <Text
          size="xs"
          fw={600}
          className="tnum"
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          {t("landed", { landed: progress.landed, total: progress.total })}
        </Text>
      </Group>
      <Progress.Root
        size="sm"
        aria-label={t("landed", {
          landed: progress.landed,
          total: progress.total,
        })}
      >
        {buckets.map((bucket) => (
          <Tooltip
            key={bucket}
            label={t(`bucket.${bucket}`, { count: progress[bucket] })}
            withinPortal
          >
            <Progress.Section
              value={percent(progress[bucket])}
              color={BUCKET_COLOR[bucket]}
              striped={bucket === "building" && progress.running}
              animated={bucket === "building" && progress.running}
            />
          </Tooltip>
        ))}
      </Progress.Root>
      {legend.length > 0 && (
        <Group gap="sm" wrap="wrap">
          {legend.map((bucket) => (
            <Group key={bucket} gap={4} wrap="nowrap">
              <Box
                w={7}
                h={7}
                bg={BUCKET_COLOR[bucket]}
                style={{ borderRadius: 2 }}
                aria-hidden
              />
              <Text size="xs" c="dimmed" className="tnum">
                {t(`bucket.${bucket}`, { count: progress[bucket] })}
              </Text>
            </Group>
          ))}
        </Group>
      )}
    </Stack>
  );
}

/** Each running epic: how many children landed, and the rest by state. */
export function EpicsList({ epics }: { epics: readonly EpicProgress[] }) {
  const t = useTranslations("Now.progress");
  if (epics.length === 0) return <Empty flush>{t("emptyEpics")}</Empty>;
  return (
    <Stack gap={0}>
      {epics.map((epic, index) => (
        <Box
          key={epic.epic}
          style={
            index > 0
              ? { borderTop: "1px solid var(--antd-color-border-secondary)" }
              : undefined
          }
        >
          <EpicBlock progress={epic} />
        </Box>
      ))}
    </Stack>
  );
}
