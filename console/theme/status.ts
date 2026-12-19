import type { BadgeVariant } from "@/lib/factory/status";
import type { Connection } from "@/lib/factory/events";

/** Mantine palette names. Live work and phase brands use the Studio primary. */
export const VARIANT_COLOR: Record<BadgeVariant, string> = {
  danger: "red",
  warning: "orange",
  info: "blue",
  brand: "blue",
  success: "green",
  neutral: "gray",
};

/** Live SSE connection — indicator dot only; badge stays neutral outline + label. */
export const CONNECTION_INDICATOR_COLOR: Record<Connection, string> = {
  connecting: "gray",
  live: "green",
  reconnecting: "orange",
  unreachable: "red",
};

/** Count pills beside section and column titles. */
export const COUNT_BADGE_COLOR = "gray";
