import type {
  BadgeVariant,
  FactoryStatus,
  StatusIcon,
} from "@/lib/factory/status";
import type { Connection } from "@/lib/factory/events";

/** Where a running issue stands against recent runs of its phase. */
export type PaceTone = "fast" | "usual" | "slow" | "unknown";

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
 * for people who cannot tell the colors apart; `running` spins in a badge and
 * pulses as a dot or bar.
 */
export const STATUS_STYLE: Record<
  FactoryStatus,
  { color: string; icon: StatusIcon; pulse?: boolean; spin?: boolean }
> = {
  running: { color: "blue", icon: "loader", pulse: true, spin: true },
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

/** Readable text colour for a status: the palette's per-scheme text step, not the filled shade. */
export const statusText = (status: FactoryStatus): string =>
  `var(--mantine-color-${STATUS_STYLE[status].color}-text)`;

/** Readable text colour for a badge variant. */
export const variantText = (variant: BadgeVariant): string =>
  `var(--mantine-color-${VARIANT_COLOR[variant]}-text)`;

/** Pace bar colours, from the variant vocabulary. */
export const PACE_COLOR: Record<PaceTone, string> = {
  fast: VARIANT_COLOR.success,
  usual: VARIANT_COLOR.info,
  slow: VARIANT_COLOR.danger,
  unknown: VARIANT_COLOR.neutral,
};

/** Epic progress segments. Waiting is the lightest neutral. */
export const BUCKET_COLOR = {
  landed: VARIANT_COLOR.success,
  building: VARIANT_COLOR.info,
  held: VARIANT_COLOR.warning,
  dropped: VARIANT_COLOR.neutral,
  waiting: `${VARIANT_COLOR.neutral}.3`,
} as const;

/** Capacity strip: a full pool is a warning, stopped epics are errors, a live daemon is fine. */
export const CAPACITY_COLOR = {
  full: VARIANT_COLOR.warning,
  stopped: VARIANT_COLOR.danger,
  alive: VARIANT_COLOR.success,
  down: VARIANT_COLOR.neutral,
} as const;

/** Lane header when it holds the oldest card overall. */
export const OLDEST_LANE_COLOR = VARIANT_COLOR.warning;

/** Trace span looks, from the variant vocabulary. A step is neutral work, a tool call is live work. */
export const SPAN_TONE: Record<
  "step" | "tool" | "error" | "retry" | "permission",
  BadgeVariant
> = {
  step: "neutral",
  tool: "info",
  error: "danger",
  retry: "warning",
  permission: "warning",
};
