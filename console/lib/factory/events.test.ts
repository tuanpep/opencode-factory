import { QueryClient } from "@tanstack/react-query";
import type { RunHealth } from "opencode-factory/api";
import { describe, expect, it } from "vitest";

import { activeRuns, approval } from "@/test-utils/fixtures";

import {
  initialConnection,
  nextConnection,
  patchActivity,
  planEvent,
  retryDelayMs,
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
  });

  it("uses the approval's issue for approval events", () => {
    for (const name of ["approval.requested", "approval.decided"] as const) {
      const plan = planEvent(name, approval);
      expect(plan.invalidate).toContainEqual(keys.board());
      expect(plan.invalidate).toContainEqual(keys.issues("bd-2"));
    }
  });

  it("refetches runs for run events", () => {
    for (const name of ["run.started", "run.ended", "run.stuck"] as const) {
      const plan = planEvent(name, { issue: "bd-3", run: "r" } as never);
      expect(plan.invalidate).toContainEqual(keys.activeRuns());
      expect(plan.invalidate).toContainEqual(keys.runsAll());
      expect(plan.invalidate).toContainEqual(keys.issues("bd-3"));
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

describe("applyEvent", () => {
  it("patches the cache and marks queries stale", () => {
    const client = new QueryClient();
    client.setQueryData(keys.activeRuns(), activeRuns);
    client.setQueryData(keys.board(), { columns: {} });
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
