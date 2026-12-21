import type { EpicsResponse, RunHealth } from "opencode-factory/api";
import { describe, expect, test } from "vitest";

import { activeRuns, epics, statsByPhase } from "@/test-utils/fixtures";

import {
  epicProgress,
  epicsInProgress,
  paceFill,
  paceOf,
  runsInProgress,
} from "./progress";

const base = epics[0] as EpicsResponse[number];
const child = Object.values(base.state.children)[0] as NonNullable<
  EpicsResponse[number]["state"]["children"][string]
>;

const withChildren = (
  children: Record<string, Partial<typeof child>>,
  planned: string[],
): EpicsResponse[number] => ({
  ...base,
  state: {
    ...base.state,
    planned,
    children: Object.fromEntries(
      Object.entries(children).map(([issue, extra]) => [
        issue,
        { ...child, hold: undefined, issue, ...extra },
      ]),
    ),
  },
});

describe("epicProgress", () => {
  test("puts every planned child in one bucket", () => {
    const summary = withChildren(
      {
        a: { merged: "sha1" },
        b: { merged: "sha2" },
        c: {},
        d: { hold: "guarded" },
        e: { dropped: "gone" },
      },
      ["a", "b", "c", "d", "e", "f", "g"],
    );
    expect(epicProgress(summary)).toMatchObject({
      landed: 2,
      building: 1,
      held: 1,
      dropped: 1,
      waiting: 2,
      total: 7,
    });
  });

  test("a merged child that was once held counts as landed", () => {
    const summary = withChildren({ a: { merged: "x", hold: "old" } }, ["a"]);
    expect(epicProgress(summary)).toMatchObject({ landed: 1, held: 0 });
  });

  test("the fixture epic: one held, one waiting", () => {
    expect(epicProgress(base)).toMatchObject({
      epic: "bd-100",
      landed: 0,
      held: 1,
      waiting: 1,
      total: 2,
      stopped: true,
    });
  });

  test("an active child run keeps a stopped epic from reading stopped", () => {
    const summary = withChildren({ "bd-3": {} }, ["bd-3"]);
    const active = activeRuns[0] as RunHealth;
    expect(epicProgress(summary)).toMatchObject({ stopped: true });
    expect(epicProgress(summary, [active])).toMatchObject({ stopped: false });
  });

  test("leaves finished epics out", () => {
    const finished = {
      ...base,
      state: { ...base.state, epic: "bd-200", status: "finished" as const },
    };
    expect(epicsInProgress([finished, base]).map((e) => e.epic)).toEqual([
      "bd-100",
    ]);
  });
});

describe("paceOf", () => {
  test("compares run time with the phase's median and p90", () => {
    expect(paceOf(100, 300, 900)).toBe("fast");
    expect(paceOf(600, 300, 900)).toBe("usual");
    expect(paceOf(901, 300, 900)).toBe("slow");
    expect(paceOf(100, null, null)).toBe("unknown");
    expect(paceOf(100, 0, 0)).toBe("unknown");
  });
});

describe("runsInProgress", () => {
  const run = activeRuns[0] as RunHealth;

  test("finds the phase step, typical time, and owning epic", () => {
    const owned = withChildren({ "bd-3": {} }, ["bd-3"]);
    const [progress] = runsInProgress([run], statsByPhase, [owned]);
    expect(progress).toMatchObject({
      issue: "bd-3",
      phase: "building",
      step: 3,
      elapsedSeconds: 600,
      typicalSeconds: 300,
      slowSeconds: 900,
      pace: "usual",
      epic: "bd-100",
    });
    expect(progress && paceFill(progress)).toBe(67);
  });

  test("without stats the pace is unknown and there is no bar", () => {
    const [progress] = runsInProgress([run], undefined, undefined);
    expect(progress).toMatchObject({ pace: "unknown", epic: undefined });
    expect(progress && paceFill(progress)).toBeUndefined();
  });

  test("a phase outside the pipeline has step -1", () => {
    const [progress] = runsInProgress(
      [{ ...run, phase: "custom" }],
      statsByPhase,
      [],
    );
    expect(progress?.step).toBe(-1);
  });

  test("longest-running first", () => {
    const list = runsInProgress(
      [
        { ...run, id: "r1", issue: "a", elapsedSeconds: 10 },
        { ...run, id: "r2", issue: "b", elapsedSeconds: 50 },
      ],
      statsByPhase,
      [],
    );
    expect(list.map((p) => p.issue)).toEqual(["b", "a"]);
  });
});
