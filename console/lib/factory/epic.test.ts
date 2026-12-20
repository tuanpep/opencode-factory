import { describe, expect, it, test } from "vitest";

import { epic, epics } from "@/test-utils/fixtures";

import {
  epicOfIssue,
  epicStatus,
  epicViewStatus,
  holdRetryAt,
  mergeQueue,
  rowStatus,
} from "./epic";

test("epicStatus uses stopped, running, finished, then idle", () => {
  expect(epicStatus(epics[0]!)).toBe("stopped");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: true,
    }),
  ).toBe("running");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: false,
      state: { ...epics[0]!.state, status: "finished" },
    }),
  ).toBe("finished");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: false,
    }),
  ).toBe("idle");
});

test("epicViewStatus marks an epic with no state as not approved", () => {
  expect(epicViewStatus(epic)).toBe("stopped");
  expect(epicViewStatus({ ...epic, stopped: false, state: undefined })).toBe(
    "not approved",
  );
});

describe("holds and the merge queue", () => {
  const child = {
    ...epics[0]!.state.children["bd-101"]!,
    hold: "Beads is busy",
    holdKind: "failure" as const,
    holdRetry: true,
    heldAt: "2026-12-19T10:00:00.000Z",
  };

  it("computes when Factory clears a retry hold", () => {
    expect(holdRetryAt(child)).toBe(Date.parse("2026-12-19T10:01:00.000Z"));
    expect(holdRetryAt({ ...child, holdRetries: 2 })).toBe(
      Date.parse("2026-12-19T10:04:00.000Z"),
    );
  });

  it("has no retry time for other holds or used-up retries", () => {
    expect(holdRetryAt({ ...child, holdRetry: undefined })).toBeUndefined();
    expect(holdRetryAt({ ...child, holdRetries: 3 })).toBeUndefined();
    expect(holdRetryAt({ ...child, hold: undefined })).toBeUndefined();
  });

  it("orders unmerged children by wave then id", () => {
    const rows = [
      { ...epic.rows[1]!, id: "bd-9", wave: 2 },
      { ...epic.rows[0]!, id: "bd-3", wave: 1 },
      { ...epic.rows[0]!, id: "bd-1", wave: 1 },
      {
        ...epic.rows[0]!,
        id: "bd-0",
        wave: 1,
        child: { ...child, merged: "abc123" },
      },
    ];
    expect(mergeQueue(rows).map((row) => row.id)).toEqual([
      "bd-1",
      "bd-3",
      "bd-9",
    ]);
  });

  it("names a row's status from its hold, then its run", () => {
    expect(rowStatus({ ...epic.rows[0]!, child })).toBe("held-retrying");
    expect(rowStatus(epic.rows[1]!)).toBe("waiting");
  });
});

test("epicOfIssue maps planned issues and children to their epic", () => {
  const map = epicOfIssue(epics);
  expect(map.get("bd-101")).toBe("bd-100");
  expect(map.get("bd-102")).toBe("bd-100");
  expect(map.get("bd-9")).toBeUndefined();
  expect(epicOfIssue(undefined).size).toBe(0);
});
