import { describe, expect, it, test } from "vitest";

import type { ChildState, RunHealth, ShipState } from "opencode-factory/api";

import {
  FACTORY_STATUSES,
  STATUS_STYLE,
  VARIANT_COLOR,
  childStatus,
  factoryStatus,
  runHealthStatus,
  runRecordStatus,
  shipStatus,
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

const run = (over: Partial<RunHealth> = {}) =>
  ({
    id: "r",
    issue: "bd-1",
    idleSeconds: 0,
    elapsedSeconds: 1,
    stuck: undefined,
    activity: undefined,
    ...over,
  }) as RunHealth;

const activity = (
  state: NonNullable<RunHealth["activity"]>["state"],
  extra: object = {},
) =>
  ({
    run: "r",
    updatedAt: "2026-12-19T00:00:00Z",
    state,
    steps: 0,
    tools: 0,
    toolErrors: 0,
    ...extra,
  }) as NonNullable<RunHealth["activity"]>;

describe("status vocabulary", () => {
  it("gives every status a color and an icon", () => {
    for (const status of FACTORY_STATUSES) {
      expect(STATUS_STYLE[status].color).toBeTruthy();
      expect(STATUS_STYLE[status].icon).toBeTruthy();
    }
    expect(Object.keys(STATUS_STYLE).sort()).toEqual(
      [...FACTORY_STATUSES].sort(),
    );
  });

  it("spins only the running loader glyph, while its dot still pulses", () => {
    for (const status of FACTORY_STATUSES) {
      expect(Boolean(STATUS_STYLE[status].spin)).toBe(status === "running");
    }
    expect(STATUS_STYLE.running.pulse).toBe(true);
  });

  it("gives no two live-attention statuses the same color and icon", () => {
    const shapes = FACTORY_STATUSES.map((s) => STATUS_STYLE[s].icon);
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it("maps words, ignoring case, and leaves phases alone", () => {
    expect(factoryStatus("Retrying")).toBe("transient");
    expect(factoryStatus("pending-approval")).toBe("awaiting");
    expect(factoryStatus("blocked")).toBe("permission");
    expect(factoryStatus("building")).toBeUndefined();
    expect(factoryStatus(undefined)).toBeUndefined();
    for (const status of FACTORY_STATUSES)
      expect(factoryStatus(status)).toBe(status);
  });

  it("maps a live run", () => {
    expect(runHealthStatus(run())).toBe("running");
    expect(runHealthStatus(run({ activity: activity("working") }))).toBe(
      "running",
    );
    expect(runHealthStatus(run({ stuck: "no output for 12 minutes" }))).toBe(
      "stuck",
    );
    expect(
      runHealthStatus(
        run({
          stuck: "waiting on permission bash",
          activity: activity("blocked", {
            permission: { action: "bash", resources: [], at: "x" },
          }),
        }),
      ),
    ).toBe("permission");
    expect(runHealthStatus(run({ activity: activity("retrying") }))).toBe(
      "transient",
    );
    expect(runHealthStatus(run({ activity: activity("failed") }))).toBe(
      "failed",
    );
  });

  it("maps a finished run, with transient and interrupted apart from failed", () => {
    expect(runRecordStatus({ result: "moved" })).toBe("passed");
    expect(runRecordStatus({ result: "pending-approval" })).toBe("awaiting");
    expect(runRecordStatus({ result: "no-outcome" })).toBe("failed");
    expect(runRecordStatus({ result: "no-outcome", transient: true })).toBe(
      "transient",
    );
    expect(
      runRecordStatus({
        result: "no-outcome",
        transient: true,
        interrupted: true,
      }),
    ).toBe("interrupted");
  });

  it("maps an epic child, with a retry hold apart from a held child", () => {
    const child = (over: Partial<ChildState>) => over as ChildState;
    expect(childStatus(child({}))).toBe("running");
    expect(childStatus(child({ merged: "abc" }))).toBe("merged");
    expect(childStatus(child({ dropped: "no longer needed" }))).toBe(
      "canceled",
    );
    expect(childStatus(child({ hold: "tests fail" }))).toBe("held");
    expect(childStatus(child({ hold: "beads busy", holdRetry: true }))).toBe(
      "held-retrying",
    );
  });

  it("maps a pull request", () => {
    const ship = (over: Partial<ShipState>) => over as ShipState;
    expect(shipStatus(ship({ status: "merged" }))).toBe("merged");
    expect(shipStatus(ship({ status: "closed" }))).toBe("canceled");
    expect(shipStatus(ship({ status: "failed" }))).toBe("failed");
    expect(shipStatus(ship({ status: "fixing" }))).toBe("running");
    expect(shipStatus(ship({ status: "waiting" }))).toBe("awaiting");
    expect(shipStatus(ship({ status: "open", checks: "pending" }))).toBe(
      "running",
    );
    expect(shipStatus(ship({ status: "open", checks: "failing" }))).toBe(
      "failed",
    );
    expect(shipStatus(ship({ status: "auto-merge", conflict: true }))).toBe(
      "failed",
    );
  });
});
