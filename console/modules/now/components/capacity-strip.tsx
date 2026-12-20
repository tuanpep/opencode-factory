"use client";

import { Badge, Group, Paper, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { CapacityResponse } from "opencode-factory/api";

/** Run slots used of the limit, epics running, and whether the daemon is alive. */
export function CapacityStrip({ capacity }: { capacity: CapacityResponse }) {
  const t = useTranslations("Now");
  const { slots, epics, daemon } = capacity;
  const full = slots.limit > 0 && slots.used >= slots.limit;
  return (
    <Paper withBorder p="sm" radius="md" data-testid="capacity-strip">
      <Group gap="xl" wrap="wrap">
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {t("capacity.slots")}
          </Text>
          <Text
            fw={600}
            ff="tabular-nums"
            c={full ? "orange" : undefined}
            data-capacity="slots"
          >
            {t("capacity.usedOf", { used: slots.used, limit: slots.limit })}
          </Text>
          {full && (
            <Badge color="orange" variant="light" size="sm">
              {t("capacity.full")}
            </Badge>
          )}
        </Group>
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {t("capacity.epics")}
          </Text>
          <Text fw={600} ff="tabular-nums" data-capacity="epics">
            {t("capacity.epicsRunning", {
              running: epics.running,
              total: epics.total,
            })}
          </Text>
          {epics.stopped > 0 && (
            <Badge color="red" variant="light" size="sm">
              {t("capacity.stopped", { count: epics.stopped })}
            </Badge>
          )}
        </Group>
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {t("capacity.daemon")}
          </Text>
          <Badge
            color={daemon.alive ? "green" : "gray"}
            variant="light"
            size="sm"
            data-capacity="daemon"
          >
            {daemon.alive ? t("capacity.alive") : t("capacity.down")}
          </Badge>
        </Group>
      </Group>
    </Paper>
  );
}
