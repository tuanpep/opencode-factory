// One place that maps a status word to a badge variant. The badge component reads this and nothing else.

export type BadgeVariant =
  "danger" | "warning" | "info" | "brand" | "success" | "neutral";

const VARIANTS: Record<BadgeVariant, string[]> = {
  danger: ["blocked", "stuck", "failed", "no-outcome", "rejected", "error"],
  warning: [
    "pending",
    "pending-approval",
    "held",
    "retrying",
    "queued",
    "not approved",
  ],
  info: ["working", "building", "review", "compacting", "running", "ready"],
  brand: ["triage", "planning"],
  success: ["done", "merged", "moved", "approved", "finished"],
  neutral: ["intake", "canceled", "closed", "waiting"],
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

/** The Mantine colour for each variant. The theme paints it in the monitor's tones: in-progress work wears the teal accent. */
export const VARIANT_COLOR: Record<BadgeVariant, string> = {
  danger: "red",
  warning: "orange",
  info: "teal",
  brand: "teal",
  success: "green",
  neutral: "gray",
};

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
