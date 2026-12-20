import { z } from "zod/v4";

export const NOTE_MAX = 1000;

/** What the confirm dialog accepts: the typed issue ID must equal the approval's issue (the API checks it again), and the note stays within the API limit. */
export function decideSchema(issue: string) {
  return z.object({
    issue: z.literal(issue),
    note: z.string().max(NOTE_MAX),
  });
}

export type DecideErrors = { issue?: "mismatch"; note?: "tooLong" };

export function validateDecide(
  issue: string,
  values: { issue: string; note: string },
): DecideErrors {
  const result = decideSchema(issue).safeParse(values);
  if (result.success) return {};
  const errors: DecideErrors = {};
  for (const problem of result.error.issues) {
    if (problem.path[0] === "issue") errors.issue = "mismatch";
    if (problem.path[0] === "note") errors.note = "tooLong";
  }
  return errors;
}

/** A fresh Idempotency-Key (8 to 128 characters). `crypto.randomUUID` needs a secure context; plain http on a LAN address does not have one. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
