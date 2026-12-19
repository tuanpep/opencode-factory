"use client";

import { Badge, Indicator } from "@mantine/core";
import { useTranslations } from "next-intl";

import type { Connection } from "@/lib/factory/events";
import { useConnection } from "@/lib/factory/live";
import { CONNECTION_INDICATOR_COLOR, COUNT_BADGE_COLOR } from "@/theme/status";

export function ConnectionBadge({ status }: { status: Connection }) {
  const t = useTranslations("Live");
  return (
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
  );
}

export function ConnectionIndicator() {
  return <ConnectionBadge status={useConnection()} />;
}
