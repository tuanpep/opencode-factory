import type {
  BoardResponse,
  EpicSummary,
  RunRecord,
} from "opencode-factory/api";
import { describe, expect, it } from "vitest";

import { buildItems, matchItems } from "./items";

const card = (id: string, title: string) => ({ id, title }) as never;

const board = {
  columns: {
    intake: [card("bd-1", "Add login page")],
    building: [
      card("bd-12", "Fix the login redirect"),
      card("of-6qt.5", "Command palette"),
    ],
  },
} as unknown as BoardResponse;

const runs = [
  { id: "run-20261219-abc", issue: "bd-12", phase: "building" },
] as RunRecord[];

const epics = [
  { state: { epic: "bd-100", title: "Console redesign" } },
] as EpicSummary[];

const items = buildItems({ board, runs, epics });

describe("buildItems", () => {
  it("lists screens, issues, runs, and epics once each", () => {
    expect(items.filter((i) => i.kind === "screen")).toHaveLength(6);
    expect(items.map((i) => i.id)).toEqual(
      expect.arrayContaining([
        "issue:bd-1",
        "issue:bd-12",
        "run:run-20261219-abc",
        "epic:bd-100",
      ]),
    );
    const again = buildItems({ board, runs: [...runs, ...runs], epics });
    expect(again).toHaveLength(items.length);
  });

  it("links to the item's page", () => {
    const hrefs = Object.fromEntries(items.map((i) => [i.id, i.href]));
    expect(hrefs["issue:of-6qt.5"]).toBe("/issues/of-6qt.5");
    expect(hrefs["run:run-20261219-abc"]).toBe("/runs/run-20261219-abc");
    expect(hrefs["epic:bd-100"]).toBe("/epics/bd-100");
    expect(hrefs["screen:flow"]).toBe("/flow");
  });

  it("copes with an empty cache", () => {
    expect(buildItems({}).every((i) => i.kind === "screen")).toBe(true);
  });
});

describe("matchItems", () => {
  it("opens the exact ID first", () => {
    const [first] = matchItems(items, "bd-1");
    expect(first?.id).toBe("issue:bd-1");
    expect(first?.href).toBe("/issues/bd-1");
  });

  it("matches an ID prefix and part, ignoring case", () => {
    expect(matchItems(items, "BD-1").map((i) => i.code)).toEqual(
      expect.arrayContaining(["bd-1", "bd-12", "bd-100"]),
    );
    expect(matchItems(items, "6qt")[0]?.code).toBe("of-6qt.5");
  });

  it("matches by title words in any order", () => {
    expect(matchItems(items, "redirect login").map((i) => i.code)).toEqual([
      "bd-12",
    ]);
    expect(matchItems(items, "console").map((i) => i.code)).toEqual(["bd-100"]);
  });

  it("matches a screen by its translated label", () => {
    const labels: Record<string, string> = { insights: "Thống kê" };
    const found = matchItems(items, "thống", {
      screenLabel: (key) => labels[key] ?? key,
    });
    expect(found.map((i) => i.id)).toEqual(["screen:insights"]);
  });

  it("returns everything up to the limit for an empty query, and nothing for a miss", () => {
    expect(matchItems(items, "", { limit: 3 })).toHaveLength(3);
    expect(matchItems(items, "zzzz")).toEqual([]);
  });
});
