// One place that maps a status word to a badge variant. The badge component reads this and nothing else.
// Tones follow Factory status: stuck, blocked, and stopped are warnings; failures are errors; live work is the brand blue.

export type BadgeVariant =
  "danger" | "warning" | "info" | "brand" | "success" | "neutral";

const VARIANTS: Record<BadgeVariant, string[]> = {
  danger: ["failed", "no-outcome", "rejected", "error"],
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
  return result === "no-outcome";
}

export { VARIANT_COLOR } from "@/theme/status";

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
