"use client";

import { Badge } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import {
  type BadgeVariant,
  statusKey,
  statusVariant,
} from "@/lib/factory/status";
import { VARIANT_COLOR } from "@/theme/status";

export function useStatusLabel() {
  const t = useTranslations("Status");
  return (status: string) => {
    const key = statusKey(status);
    return t.has(key) ? t(key) : status;
  };
}

const LIVE_STATUS = new Set(["running", "working", "compacting"]);
const FADED_STATUS = new Set(["canceled", "dropped"]);

export function VariantBadge({
  variant,
  children,
  dataStatus,
}: {
  variant: BadgeVariant;
  children: ReactNode;
  dataStatus?: string;
}) {
  const live = Boolean(dataStatus && LIVE_STATUS.has(dataStatus));
  const faded = Boolean(dataStatus && FADED_STATUS.has(dataStatus));
  return (
    <Badge
      color={VARIANT_COLOR[variant]}
      variant="light"
      data-status={dataStatus}
      leftSection={
        live ? <span className="status-live-dot" aria-hidden /> : undefined
      }
      style={{
        flexShrink: 0,
        whiteSpace: "nowrap",
        opacity: faded ? 0.65 : undefined,
      }}
    >
      {children}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string | undefined }) {
  const label = useStatusLabel();
  if (!status) return null;
  return (
    <VariantBadge variant={statusVariant(status)} dataStatus={status}>
      {label(status)}
    </VariantBadge>
  );
}
