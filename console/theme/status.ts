import type {
  BadgeVariant,
  FactoryStatus,
  StatusIcon,
} from "@/lib/factory/status";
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

/**
 * Color and shape of each Factory status. The shape (icon) carries the meaning
 * for people who cannot tell the colors apart; `running` also pulses.
 */
export const STATUS_STYLE: Record<
  FactoryStatus,
  { color: string; icon: StatusIcon; pulse?: boolean }
> = {
  running: { color: "blue", icon: "loader", pulse: true },
  awaiting: { color: "orange", icon: "user-question" },
  held: { color: "orange", icon: "pause" },
  "held-retrying": { color: "gray", icon: "refresh" },
  stuck: { color: "red", icon: "alert-triangle" },
  permission: { color: "red", icon: "lock" },
  failed: { color: "red", icon: "circle-x" },
  transient: { color: "orange", icon: "cloud-off" },
  interrupted: { color: "gray", icon: "player-stop" },
  passed: { color: "green", icon: "circle-check" },
  merged: { color: "violet", icon: "git-merge" },
  canceled: { color: "gray", icon: "ban" },
};

/** Colors for the run outcome series in Insights, from the status vocabulary above. */
export const OUTCOME_COLOR = {
  passed: STATUS_STYLE.passed.color,
  failed: STATUS_STYLE.failed.color,
  noOutcome: "yellow",
  transient: STATUS_STYLE.transient.color,
  interrupted: STATUS_STYLE.interrupted.color,
} as const;
