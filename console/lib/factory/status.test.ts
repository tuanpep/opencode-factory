import { describe, expect, it, test } from "vitest";

import {
  VARIANT_COLOR,
  attemptsVariant,
  notableRunResult,
  statusKey,
  statusVariant,
} from "./status";

describe("statusVariant", () => {
  it.each([
    ["danger", ["failed", "no-outcome", "rejected"]],
    [
      "warning",
      [
        "pending",
        "pending-approval",
        "held",
        "retrying",
        "not approved",
        "stuck",
        "blocked",
        "stopped",
      ],
    ],
    ["info", ["working", "building", "review", "compacting", "queued"]],
    ["brand", ["triage", "planning"]],
    ["success", ["done", "merged", "moved", "approved", "closed"]],
    ["neutral", ["intake", "canceled", "waiting", "idle", "ready"]],
  ] as const)("maps %s", (variant, words) => {
    for (const word of words) expect(statusVariant(word)).toBe(variant);
  });

  it("ignores case and treats unknown words as neutral", () => {
    expect(statusVariant("FAILED")).toBe("danger");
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

describe("attemptsVariant", () => {
  it("maps any retry count to danger", () => {
    expect(attemptsVariant(0)).toBe("neutral");
    expect(attemptsVariant(1)).toBe("danger");
    expect(attemptsVariant(2)).toBe("danger");
    expect(attemptsVariant(3)).toBe("danger");
  });
});

test("notableRunResult keeps a missing outcome, not a move or a stale approval", () => {
  expect(notableRunResult("moved")).toBe(false);
  expect(notableRunResult("pending-approval")).toBe(false);
  expect(notableRunResult("no-outcome")).toBe(true);
});
