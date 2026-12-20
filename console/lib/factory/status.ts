import type {
  ChildState,
  RunHealth,
  RunRecord,
  ShipState,
} from "opencode-factory/api";

// One place that maps a status word to a badge variant. The badge component reads this and nothing else.
// Tones follow Factory status: stuck, blocked, and stopped are warnings; failures are errors; live work is the brand blue.

export type BadgeVariant =
  "danger" | "warning" | "info" | "brand" | "success" | "neutral";

const VARIANTS: Record<BadgeVariant, string[]> = {
  danger: ["failed", "no-outcome", "tampered", "rejected", "error"],
  warning: [
    "pending",
    "pending-approval",
    "held",
    "retrying",
    "not approved",
    "stuck",
    "blocked",
    "stopped",
  ],
  info: [
    "working",
    "building",
    "review",
    "compacting",
    "running",
    "queued",
    "fixing",
    "auto-merge",
  ],
  brand: ["triage", "planning"],
  success: ["done", "merged", "moved", "approved", "finished", "closed"],
  neutral: [
    "intake",
    "canceled",
    "waiting",
    "idle",
    "dropped",
    "open",
    "ready",
  ],
};

const LOOKUP = new Map<string, BadgeVariant>(
  (Object.entries(VARIANTS) as [BadgeVariant, string[]][]).flatMap(
    ([variant, words]) => words.map((word) => [word, variant] as const),
  ),
);

/** The variant for a status word. Unknown words are neutral. */
export function statusVariant(status: string | undefined): BadgeVariant {
  return LOOKUP.get((status ?? "").trim().toLowerCase()) ?? "neutral";
}

/** Badge tone for retry counts on board cells — not a workflow status word. */
export function attemptsVariant(attempts: number): BadgeVariant {
  return attempts > 0 ? "danger" : "neutral";
}

/** Last-run results worth a badge on a board card. Column and approvals already show the rest. */
export function notableRunResult(result: string | undefined): boolean {
  return result === "no-outcome" || result === "tampered";
}

export { STATUS_STYLE, VARIANT_COLOR } from "@/theme/status";

/** The i18n key suffix for a status word: lower case, with spaces and hyphens as underscores. */
export function statusKey(status: string): string {
  return status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export const PHASE_COLUMNS = [
  "intake",
  "triage",
  "planning",
  "building",
  "review",
  "done",
] as const;
export type PhaseColumn = (typeof PHASE_COLUMNS)[number];

/**
 * The vocabulary an operator learns once. Each status has a color, a shape, and a label
 * (`theme/status.ts` and `Status.json` in each locale); no component picks its own.
 */
export const FACTORY_STATUSES = [
  "running",
  "awaiting",
  "held",
  "held-retrying",
  "stuck",
  "permission",
  "failed",
  "transient",
  "interrupted",
  "passed",
  "merged",
  "canceled",
] as const;
export type FactoryStatus = (typeof FACTORY_STATUSES)[number];

/** Icon names the status badge knows how to draw. */
export type StatusIcon =
  | "loader"
  | "user-question"
  | "pause"
  | "refresh"
  | "alert-triangle"
  | "lock"
  | "circle-x"
  | "cloud-off"
  | "player-stop"
  | "circle-check"
  | "git-merge"
  | "ban";

const STATUS_WORDS: Record<FactoryStatus, string[]> = {
  running: ["running", "working", "compacting", "fixing"],
  awaiting: ["awaiting", "pending", "pending-approval", "not approved"],
  held: ["held"],
  "held-retrying": ["held-retrying"],
  stuck: ["stuck", "stopped"],
  permission: ["permission", "blocked"],
  failed: ["failed", "no-outcome", "tampered", "rejected", "error"],
  transient: ["transient", "retrying"],
  interrupted: ["interrupted"],
  passed: ["passed", "done", "approved", "moved", "finished", "closed"],
  merged: ["merged"],
  canceled: ["canceled", "dropped"],
};

const STATUS_LOOKUP = new Map<string, FactoryStatus>(
  (Object.entries(STATUS_WORDS) as [FactoryStatus, string[]][]).flatMap(
    ([status, words]) => words.map((word) => [word, status] as const),
  ),
);

/** The status a word belongs to, or undefined for phases and other plain words, which stay neutral. */
export function factoryStatus(
  word: string | undefined,
): FactoryStatus | undefined {
  return STATUS_LOOKUP.get((word ?? "").trim().toLowerCase());
}

/** Status of a live run: permission wait, stuck, retrying (a passing failure), or running. */
export function runHealthStatus(run: RunHealth): FactoryStatus {
  const activity = run.activity;
  if (activity?.permission || activity?.state === "blocked")
    return "permission";
  if (run.stuck) return "stuck";
  if (activity?.state === "retrying") return "transient";
  if (activity?.state === "failed") return "failed";
  if (activity?.state === "finished") return "passed";
  return "running";
}

/** Status of a finished run. Interrupted and transient are not failures: Factory retries them. */
export function runRecordStatus(
  run: Pick<RunRecord, "result" | "transient" | "interrupted">,
): FactoryStatus {
  if (run.interrupted) return "interrupted";
  if (run.transient) return "transient";
  return run.result === "no-outcome" || run.result === "tampered"
    ? "failed"
    : run.result === "pending-approval"
      ? "awaiting"
      : "passed";
}

/** Status of an epic child: merged, dropped, held (a retry hold clears itself), or building. */
export function childStatus(child: ChildState): FactoryStatus {
  if (child.merged) return "merged";
  if (child.dropped) return "canceled";
  if (child.hold) return child.holdRetry ? "held-retrying" : "held";
  return "running";
}

/** Status of an epic's pull request. */
export function shipStatus(ship: ShipState): FactoryStatus {
  switch (ship.status) {
    case "merged":
      return "merged";
    case "closed":
      return "canceled";
    case "failed":
      return "failed";
    case "fixing":
      return "running";
    case "waiting":
      return "awaiting";
    case "open":
    case "auto-merge":
      return ship.checks === "failing" || ship.conflict ? "failed" : "running";
  }
}
