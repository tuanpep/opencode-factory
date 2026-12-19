import { describe, expect, it } from "vitest";

import { VARIANT_COLOR, statusKey, statusVariant } from "./status";

describe("statusVariant", () => {
  it.each([
    ["danger", ["blocked", "stuck", "failed", "no-outcome", "rejected"]],
    [
      "warning",
      [
        "pending",
        "pending-approval",
        "held",
        "retrying",
        "queued",
        "not approved",
      ],
    ],
    ["info", ["working", "building", "review", "compacting"]],
    ["brand", ["triage", "planning"]],
    ["success", ["done", "merged", "moved", "approved"]],
    ["neutral", ["intake", "canceled", "closed", "waiting"]],
  ] as const)("maps %s", (variant, words) => {
    for (const word of words) expect(statusVariant(word)).toBe(variant);
  });

  it("ignores case and treats unknown words as neutral", () => {
    expect(statusVariant("BLOCKED")).toBe("danger");
    expect(statusVariant("whatever")).toBe("neutral");
    expect(statusVariant(undefined)).toBe("neutral");
  });

  it("gives every variant a theme colour", () => {
    expect(Object.keys(VARIANT_COLOR).sort()).toEqual([
      "brand",
      "danger",
      "info",
      "neutral",
      "success",
      "warning",
    ]);
  });

  it("builds message keys", () => {
    expect(statusKey("not approved")).toBe("not_approved");
    expect(statusKey("no-outcome")).toBe("no_outcome");
  });
});
