import { QueryClient } from "@tanstack/react-query";
import type { RunHealth } from "opencode-factory/api";
import { describe, expect, it } from "vitest";

import { activeRuns, approval } from "@/test-utils/fixtures";

import {
  EVENT_BUFFER_SIZE,
  initialConnection,
  initialStream,
  isStale,
  nextConnection,
  nextStream,
  patchActivity,
  patchRunState,
  planEvent,
  pushEntry,
  retryDelayMs,
  STALE_AFTER_MS,
  type StreamEntry,
} from "./events";
import { keys } from "./keys";
import { applyEvent } from "./live";

describe("planEvent", () => {
  it("refetches the board and the issue after a phase move", () => {
    const plan = planEvent("phase.moved", {
      issue: "bd-1",
      from: "building",
      to: "review",
    } as never);
    expect(plan.all).toBe(false);
    expect(plan.invalidate).toContainEqual(keys.board());
    expect(plan.invalidate).toContainEqual(keys.issues("bd-1"));
    // An open epic detail shows its children's phases and approvals.
    expect(plan.invalidate).toContainEqual(keys.epic());
    expect(plan.invalidate).toContainEqual(keys.openEpics());
  });

  it("uses the approval's issue for approval events", () => {
    for (const name of ["approval.requested", "approval.decided"] as const) {
      const plan = planEvent(name, approval);
      expect(plan.invalidate).toContainEqual(keys.board());
      expect(plan.invalidate).toContainEqual(keys.issues("bd-2"));
      expect(plan.invalidate).toContainEqual(keys.epic());
    }
  });

  it("refetches runs for run events", () => {
    for (const name of ["run.started", "run.ended", "run.stuck"] as const) {
      const plan = planEvent(name, { issue: "bd-3", run: "r" } as never);
      expect(plan.invalidate).toContainEqual(keys.activeRuns());
      expect(plan.invalidate).toContainEqual(keys.runsAll());
      expect(plan.invalidate).toContainEqual(keys.issues("bd-3"));
      expect(plan.invalidate).toContainEqual(keys.epic());
    }
    // Board attention can change when a run starts or ends.
    expect(
      planEvent("run.ended", { issue: "bd-3", run: "r" } as never).invalidate,
    ).toContainEqual(keys.board());
    expect(
      planEvent("run.started", { issue: "bd-3", run: "r" } as never).invalidate,
    ).toContainEqual(keys.board());
  });

  it("refetches capacity when a run starts or ends, not when it is stuck", () => {
    for (const name of ["run.started", "run.ended"] as const)
      expect(
        planEvent(name, { issue: "bd-3", run: "r" } as never).invalidate,
      ).toContainEqual(keys.capacity());
    expect(
      planEvent("run.stuck", { issue: "bd-3", run: "r" } as never).invalidate,
    ).not.toContainEqual(keys.capacity());
  });

  it("refetches the ended run's session for its final events", () => {
    const plan = planEvent("run.ended", {
      run: "r",
      issue: "bd-3",
      record: undefined,
    });
    expect(plan.invalidate).toContainEqual(keys.session("r"));
  });

  it("refetches the trace of the run and any epic detail for permission and retry events", () => {
    for (const name of ["run.permission", "run.retry"] as const) {
      const plan = planEvent(name, { run: "r1", issue: "bd-3" } as never);
      expect(plan.invalidate).toContainEqual(keys.trace("r1"));
      expect(plan.invalidate).toContainEqual(keys.epic());
    }
  });

  it("patches run activity instead of refetching", () => {
    expect(
      planEvent("run.activity", { run: "r", issue: "bd-3" } as never)
        .invalidate,
    ).toEqual([]);
  });

  it("refetches epics for epic.child", () => {
    const plan = planEvent("epic.child", {
      epic: "bd-100",
      issue: "bd-101",
    } as never);
    expect(plan.invalidate).toContainEqual(keys.epics());
    expect(plan.invalidate).toContainEqual(keys.openEpics());
    expect(plan.invalidate).toContainEqual(keys.epic("bd-100"));
  });

  it("refetches everything on resync", () => {
    expect(planEvent("resync", undefined).all).toBe(true);
  });
});

describe("patchActivity", () => {
  const run = activeRuns[0] as RunHealth;
  const change = {
    run: run.id,
    issue: run.issue,
    activity: {
      ...(run.activity as NonNullable<RunHealth["activity"]>),
      steps: 99,
    },
  };

  it("replaces the activity of the matching run", () => {
    expect(patchActivity(activeRuns, change)?.[0]?.activity?.steps).toBe(99);
  });

  it("leaves the list alone when the run is unknown or the list is missing", () => {
    expect(patchActivity(activeRuns, { ...change, run: "other" })).toBe(
      activeRuns,
    );
    expect(patchActivity(undefined, change)).toBeUndefined();
  });
});

describe("patchRunState", () => {
  const run = activeRuns[0] as RunHealth;

  it("marks the run blocked with its permission request", () => {
    const permission = { action: "edit", resources: ["/x"], at: "t" };
    const next = patchRunState(activeRuns, {
      run: run.id,
      issue: run.issue,
      permission,
    });
    expect(next?.[0]?.activity?.state).toBe("blocked");
    expect(next?.[0]?.activity?.permission).toEqual(permission);
  });

  it("marks the run retrying with its attempt", () => {
    const next = patchRunState(activeRuns, {
      run: run.id,
      issue: run.issue,
      retry: { attempt: 2, message: "busy" },
    });
    expect(next?.[0]?.activity?.state).toBe("retrying");
    expect(next?.[0]?.activity?.retry?.attempt).toBe(2);
  });

  it("leaves the list alone for an unknown run", () => {
    expect(
      patchRunState(activeRuns, {
        run: "other",
        issue: "x",
        retry: { attempt: 1, message: "" },
      }),
    ).toBe(activeRuns);
  });
});

describe("applyEvent", () => {
  it("patches the cache and marks queries stale", () => {
    const client = new QueryClient();
    client.setQueryData(keys.activeRuns(), activeRuns);
    client.setQueryData(keys.board(), { columns: {} });
    client.setQueryData(keys.boardUnscoped(), { columns: {} });
    const run = activeRuns[0] as RunHealth;
    applyEvent(client, "run.activity", {
      run: run.id,
      issue: run.issue,
      activity: {
        ...(run.activity as NonNullable<RunHealth["activity"]>),
        steps: 7,
      },
    });
    expect(
      client.getQueryData<RunHealth[]>(keys.activeRuns())?.[0]?.activity?.steps,
    ).toBe(7);
    applyEvent(client, "phase.moved", { issue: "bd-1", to: "review" } as never);
    expect(client.getQueryState(keys.board())?.isInvalidated).toBe(true);
    expect(client.getQueryState(keys.boardUnscoped())?.isInvalidated).toBe(
      true,
    );
  });

  it("invalidates everything on resync", () => {
    const client = new QueryClient();
    client.setQueryData(keys.epics(), []);
    applyEvent(client, "resync", undefined);
    expect(client.getQueryState(keys.epics())?.isInvalidated).toBe(true);
  });
});

describe("connection state", () => {
  it("goes live on open and resets failures", () => {
    const failed = nextConnection(initialConnection, { type: "error" });
    expect(failed.status).toBe("reconnecting");
    expect(nextConnection(failed, { type: "open" })).toEqual({
      status: "live",
      failures: 0,
    });
  });

  it("is unreachable after three failures in a row, until it opens", () => {
    let state = initialConnection;
    for (let i = 0; i < 3; i++)
      state = nextConnection(state, { type: "error" });
    expect(state.status).toBe("unreachable");
    expect(nextConnection(state, { type: "retry" }).status).toBe("unreachable");
    expect(nextConnection(state, { type: "open" }).status).toBe("live");
  });

  it("backs off up to 15 seconds", () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 15000, 15000,
    ]);
  });
});

describe("stream state", () => {
  it("is stale only after the stream has been down for 30 seconds", () => {
    const down = nextStream(initialStream, { type: "error", at: 1_000 });
    expect(down.downSince).toBe(1_000);
    expect(isStale(down, 1_000 + STALE_AFTER_MS - 1)).toBe(false);
    expect(isStale(down, 1_000 + STALE_AFTER_MS)).toBe(true);
    expect(isStale(initialStream, 10 ** 12)).toBe(false);
  });

  it("keeps the first failure time across retries and later failures", () => {
    let state = nextStream(initialStream, { type: "error", at: 1_000 });
    state = nextStream(state, { type: "retry", at: 2_000 });
    state = nextStream(state, { type: "error", at: 3_000 });
    expect(state.downSince).toBe(1_000);
  });

  it("clears the stale mark when the stream opens again", () => {
    let state = nextStream(initialStream, { type: "error", at: 1_000 });
    state = nextStream(state, { type: "open", at: 60_000 });
    expect(state.status).toBe("live");
    expect(state.downSince).toBeUndefined();
    expect(isStale(state, 10 ** 12)).toBe(false);
  });

  it("records the time of the last event", () => {
    const state = nextStream(initialStream, { type: "event", at: 5 });
    expect(state.lastEventAt).toBe(5);
  });
});

describe("event ring buffer", () => {
  const entry = (n: number): StreamEntry => ({
    id: String(n),
    event: "phase.moved",
    data: { n },
    at: n,
  });

  it("holds the newest 500 events, oldest first", () => {
    let buffer: StreamEntry[] = [];
    for (let n = 1; n <= EVENT_BUFFER_SIZE + 25; n++)
      buffer = pushEntry(buffer, entry(n));
    expect(buffer).toHaveLength(500);
    expect(buffer[0]?.id).toBe("26");
    expect(buffer.at(-1)?.id).toBe("525");
  });

  it("does not change the buffer it was given", () => {
    const before = [entry(1)];
    pushEntry(before, entry(2));
    expect(before).toHaveLength(1);
  });
});
