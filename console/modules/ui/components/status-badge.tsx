"use client";

import { Badge, Tooltip } from "@mantine/core";
import {
  IconAlertTriangle,
  IconBan,
  IconCircleCheck,
  IconCircleX,
  IconCloudOff,
  IconGitMerge,
  IconLoader2,
  IconLock,
  IconPlayerPause,
  IconPlayerStop,
  IconRefresh,
  IconUserQuestion,
  type Icon,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import {
  type BadgeVariant,
  factoryStatus,
  type StatusIcon,
  statusKey,
  statusVariant,
} from "@/lib/factory/status";
import { STATUS_STYLE, VARIANT_COLOR } from "@/theme/status";

export function useStatusLabel() {
  const t = useTranslations("Status");
  return (status: string) => {
    const key = statusKey(status);
    return t.has(key) ? t(key) : status;
  };
}

const ICONS: Record<StatusIcon, Icon> = {
  loader: IconLoader2,
  "user-question": IconUserQuestion,
  pause: IconPlayerPause,
  refresh: IconRefresh,
  "alert-triangle": IconAlertTriangle,
  lock: IconLock,
  "circle-x": IconCircleX,
  "cloud-off": IconCloudOff,
  "player-stop": IconPlayerStop,
  "circle-check": IconCircleCheck,
  "git-merge": IconGitMerge,
  ban: IconBan,
};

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
  const faded = Boolean(dataStatus && FADED_STATUS.has(dataStatus));
  return (
    <Badge
      color={VARIANT_COLOR[variant]}
      variant="light"
      data-status={dataStatus}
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

/**
 * A status word as icon plus label. The icon shape carries the meaning without color. With
 * `iconOnly`, the label stays available to screen readers and as a tooltip.
 */
export function StatusBadge({
  status,
  iconOnly = false,
}: {
  status: string | undefined;
  iconOnly?: boolean;
}) {
  const label = useStatusLabel();
  if (!status) return null;
  const known = factoryStatus(status);
  const text = label(status);
  if (!known) {
    return (
      <VariantBadge variant={statusVariant(status)} dataStatus={status}>
        {text}
      </VariantBadge>
    );
  }
  const style = STATUS_STYLE[known];
  const Glyph = ICONS[style.icon];
  const icon = (
    <Glyph
      size={14}
      aria-hidden
      className={
        style.spin ? "status-spin" : style.pulse ? "status-pulse" : undefined
      }
    />
  );
  const faded = FADED_STATUS.has(status);
  const badge = (
    <Badge
      color={style.color}
      variant="light"
      data-status={status}
      data-factory-status={known}
      leftSection={icon}
      aria-label={iconOnly ? text : undefined}
      style={{
        flexShrink: 0,
        whiteSpace: "nowrap",
        opacity: faded ? 0.65 : undefined,
      }}
      styles={iconOnly ? { section: { marginInlineEnd: 0 } } : undefined}
    >
      {iconOnly ? null : text}
    </Badge>
  );
  return iconOnly ? <Tooltip label={text}>{badge}</Tooltip> : badge;
}
