"use client";

import { Badge } from "@mantine/core";
import { useTranslations } from "next-intl";

import { VARIANT_COLOR, statusKey, statusVariant } from "@/lib/factory/status";

export function useStatusLabel() {
  const t = useTranslations("Status");
  return (status: string) => {
    const key = statusKey(status);
    return t.has(key) ? t(key) : status;
  };
}

export function StatusBadge({ status }: { status: string | undefined }) {
  const label = useStatusLabel();
  if (!status) return null;
  return (
    <Badge color={VARIANT_COLOR[statusVariant(status)]} data-status={status}>
      {label(status)}
    </Badge>
  );
}
