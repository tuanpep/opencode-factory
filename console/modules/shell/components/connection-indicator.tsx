"use client";

import { Badge, Indicator } from "@mantine/core";
import { useTranslations } from "next-intl";

import type { Connection } from "@/lib/factory/events";
import { useConnection } from "@/lib/factory/live";

const COLORS: Record<Connection, string> = {
  connecting: "gray",
  live: "green",
  reconnecting: "orange",
  unreachable: "red",
};

export function ConnectionBadge({ status }: { status: Connection }) {
  const t = useTranslations("Live");
  return (
    <Badge
      variant="outline"
      color="gray"
      role="status"
      aria-live="polite"
      leftSection={
        <Indicator
          color={COLORS[status]}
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
