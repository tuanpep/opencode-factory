"use client";

import { Box, Tooltip } from "@mantine/core";

import type { FactoryStatus } from "@/lib/factory/status";
import { STATUS_STYLE } from "@/theme/status";

import { useStatusLabel } from "./status-badge";

/** A small coloured dot for a status, with its label as tooltip and accessible name. */
export function StatusDot({
  status,
  size = 8,
}: {
  status: FactoryStatus;
  size?: number;
}) {
  const label = useStatusLabel();
  const style = STATUS_STYLE[status];
  const text = label(status);
  return (
    <Tooltip label={text} withinPortal>
      <Box
        role="img"
        aria-label={text}
        data-status-dot={status}
        className={style.pulse ? "status-pulse" : undefined}
        w={size}
        h={size}
        bg={`var(--mantine-color-${style.color}-filled)`}
        style={{ borderRadius: "50%", flexShrink: 0 }}
      />
    </Tooltip>
  );
}
