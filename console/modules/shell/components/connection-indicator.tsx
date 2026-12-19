"use client";

import { Badge, Group, Indicator, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import type { Connection } from "@/lib/factory/events";
import { useStream } from "@/lib/factory/live";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import { CONNECTION_INDICATOR_COLOR, COUNT_BADGE_COLOR } from "@/theme/status";

export function ConnectionBadge({
  status,
  lastEventAt,
}: {
  status: Connection;
  /** Epoch milliseconds of the last stream event. */
  lastEventAt?: number | undefined;
}) {
  const t = useTranslations("Live");
  const shell = useTranslations("Shell");
  return (
    <Group gap="xs" wrap="nowrap">
      <Badge
        variant="outline"
        color={COUNT_BADGE_COLOR}
        role="status"
        aria-live="polite"
        leftSection={
          <Indicator
            color={CONNECTION_INDICATOR_COLOR[status]}
            size={8}
            processing={status === "reconnecting"}
            withBorder
          />
        }
      >
        {t(status)}
      </Badge>
      <Text size="xs" c="dimmed" visibleFrom="sm" data-testid="last-event">
        {lastEventAt === undefined ? (
          shell("noEvents")
        ) : (
          <>
            {shell("lastEvent")}{" "}
            <RelativeTime iso={new Date(lastEventAt).toISOString()} span />
          </>
        )}
      </Text>
    </Group>
  );
}

export function ConnectionIndicator() {
  const { status, lastEventAt } = useStream();
  return <ConnectionBadge status={status} lastEventAt={lastEventAt} />;
}
