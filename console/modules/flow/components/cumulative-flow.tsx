"use client";

import { AreaChart } from "@mantine/charts";
import {
  Box,
  Button,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useStats } from "@/lib/factory/queries";
import { PHASE_COLUMNS, statusVariant } from "@/lib/factory/status";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { useStatusLabel } from "@/modules/ui/components/status-badge";
import { TimeRange, useStatsRange } from "@/modules/ui/components/time-range";
import { VARIANT_COLOR } from "@/theme/status";

import { cfdRows, latestCounts, type CfdRow } from "../lib/cumulative";

/** Darker for later phases, so the bands read as a progression. */
const SHADE: Record<(typeof PHASE_COLUMNS)[number], number> = {
  intake: 4,
  triage: 2,
  planning: 4,
  building: 6,
  review: 8,
  done: 6,
};

export function CumulativeFlowChart({ rows }: { rows: CfdRow[] }) {
  const t = useTranslations("Flow");
  const label = useStatusLabel();
  if (rows.length === 0)
    return (
      <Text size="sm" c="dimmed">
        {t("cfd.empty")}
      </Text>
    );
  return (
    <Stack gap="xs">
      <AreaChart
        h={220}
        data={rows}
        dataKey="day"
        type="stacked"
        withLegend
        withDots={false}
        curveType="monotone"
        series={PHASE_COLUMNS.map((phase) => ({
          name: phase,
          label: label(phase),
          color: `${VARIANT_COLOR[statusVariant(phase)]}.${SHADE[phase]}`,
        }))}
      />
      <Group gap="md" wrap="wrap" data-testid="cfd-latest">
        {latestCounts(rows).map(({ phase, count }) => (
          <Text key={phase} size="xs" c="dimmed">
            {label(phase)}: {count}
          </Text>
        ))}
      </Group>
    </Stack>
  );
}

function CumulativeFlowBody() {
  const [range, setRange] = useStatsRange();
  const stats = useStats(range, "day");
  return (
    <Stack gap="sm">
      <Group>
        <TimeRange value={range} onChange={(next) => void setRange(next)} />
      </Group>
      <QueryBoundary query={stats}>
        {(data) => <CumulativeFlowChart rows={cfdRows(data.flow)} />}
      </QueryBoundary>
    </Stack>
  );
}

/** Cards per phase per day. A band that widens over the days is a bottleneck. Collapsed until opened. */
export function CumulativeFlow({
  defaultOpen = false,
  open: controlled,
}: {
  defaultOpen?: boolean;
  /** When given, the parent owns the toggle (the Flow toolbar) and this shows only the chart. */
  open?: boolean;
}) {
  const t = useTranslations("Flow");
  const [own, setOpen] = useState(defaultOpen);
  const id = useId();
  if (controlled !== undefined)
    return controlled ? (
      <Box className="panel" p="sm" data-testid="cumulative-flow" id={id}>
        <CumulativeFlowBody />
      </Box>
    ) : null;
  const open = own;
  return (
    <Paper withBorder p="xs" radius="md" data-testid="cumulative-flow">
      <Button
        variant="subtle"
        size="compact-sm"
        leftSection={
          open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />
        }
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        {t("cfd.title")}
      </Button>
      <Collapse expanded={open} id={id}>
        {open && <CumulativeFlowBody />}
      </Collapse>
    </Paper>
  );
}
