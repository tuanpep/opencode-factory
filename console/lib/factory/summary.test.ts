import { describe, expect, it } from "vitest";

import {
  activeRuns,
  board,
  epic,
  epics,
  runRecord,
} from "@/test-utils/fixtures";

import { groupByWave } from "./epic";
import {
  costToday,
  heldChildren,
  openIssueCount,
  pendingApprovals,
  stoppedEpics,
  stuckRuns,
} from "./summary";
import { buildTimeline } from "./timeline";

describe("summary", () => {
  it("counts what waits, what is open, and what is stuck", () => {
    expect(pendingApprovals(board)).toHaveLength(1);
    expect(heldChildren(epics)).toHaveLength(1);
    expect(openIssueCount(board)).toBe(4);
    expect(stuckRuns(activeRuns)).toHaveLength(1);
    expect(stoppedEpics(epics)).toHaveLength(1);
  });

  it("sums the cost of today's runs only", () => {
    const old = {
      ...runRecord,
      id: "old",
      endedAt: "2020-01-01T00:00:00Z",
      startedAt: "2020-01-01T00:00:00Z",
    };
    expect(costToday([runRecord, old])).toBeCloseTo(0.42);
  });
});

describe("groupByWave", () => {
  it("orders waves and puts rows without a wave last", () => {
    const rows = [
      { ...epic.rows[1]!, wave: undefined, id: "x" },
      { ...epic.rows[1]!, wave: 2 },
      { ...epic.rows[0]!, wave: 1 },
    ];
    expect(groupByWave(rows).map((group) => group.wave)).toEqual([
      1,
      2,
      undefined,
    ]);
  });
});

describe("buildTimeline", () => {
  it("merges events, runs, and approvals newest first", () => {
    const items = buildTimeline({
      events: [{ issue: "bd-1", at: "2026-12-19T08:00:00Z" }],
      runs: [{ ...runRecord, startedAt: "2026-12-19T09:00:00Z" }],
      approvals: [
        {
          id: "a",
          status: "pending",
          requestedAt: "2026-12-19T10:00:00Z",
        } as never,
      ],
    });
    expect(items.map((item) => item.kind)).toEqual([
      "approval",
      "run",
      "event",
    ]);
  });
});
