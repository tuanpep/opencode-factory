"use client";

import { Badge, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { CapacityResponse } from "opencode-factory/api";

import { CAPACITY_COLOR, variantText } from "@/theme/status";

/** Segments of the status bar: run slots used of the limit, epics running, and whether the daemon is alive. */
export function CapacityStrip({ capacity }: { capacity: CapacityResponse }) {
  const t = useTranslations("Now");
  const { slots, epics, daemon } = capacity;
  const full = slots.limit > 0 && slots.used >= slots.limit;
  return (
    <>
      <div className="status-seg" data-testid="capacity-strip">
        <Text size="xs" c="dimmed">
          {t("capacity.slots")}
        </Text>
        <Text
          fw={600}
          className="tnum"
          c={full ? variantText("warning") : undefined}
          data-capacity="slots"
        >
          {t("capacity.usedOf", { used: slots.used, limit: slots.limit })}
        </Text>
        {full && (
          <Badge color={CAPACITY_COLOR.full} variant="light" size="sm">
            {t("capacity.full")}
          </Badge>
        )}
      </div>
      <div className="status-seg">
        <Text size="xs" c="dimmed">
          {t("capacity.epics")}
        </Text>
        <Text fw={600} className="tnum" data-capacity="epics">
          {t("capacity.epicsRunning", {
            running: epics.running,
            total: epics.total,
          })}
        </Text>
        {epics.stopped > 0 && (
          <Badge color={CAPACITY_COLOR.stopped} variant="light" size="sm">
            {t("capacity.stopped", { count: epics.stopped })}
          </Badge>
        )}
      </div>
      <div className="status-seg">
        <Text size="xs" c="dimmed">
          {t("capacity.daemon")}
        </Text>
        <Badge
          color={daemon.alive ? CAPACITY_COLOR.alive : CAPACITY_COLOR.down}
          variant="light"
          size="sm"
          data-capacity="daemon"
        >
          {daemon.alive ? t("capacity.alive") : t("capacity.down")}
        </Badge>
      </div>
    </>
  );
}
