import { expect, test } from "vitest";

import { loadRunsSearchParams } from "./search-params";

test("defaults to the 24 hour timeline with no filters", () => {
  expect(loadRunsSearchParams({})).toEqual({
    issue: "",
    view: "timeline",
    range: "24h",
    group: "slot",
    phase: "",
    result: "",
    epic: "",
  });
});

test("reads the issue filter from search params", () => {
  expect(loadRunsSearchParams({ issue: "bd-3" }).issue).toBe("bd-3");
});

test("reads the view, range, grouping, and filters from the URL", () => {
  expect(
    loadRunsSearchParams({
      view: "table",
      range: "7d",
      group: "epic",
      phase: "building",
      result: "failed",
      epic: "bd-100",
    }),
  ).toEqual({
    issue: "",
    view: "table",
    range: "7d",
    group: "epic",
    phase: "building",
    result: "failed",
    epic: "bd-100",
  });
});

test("ignores a view, range, or grouping it does not know", () => {
  const params = loadRunsSearchParams({
    view: "gantt",
    range: "1y",
    group: "x",
  });
  expect(params.view).toBe("timeline");
  expect(params.range).toBe("24h");
  expect(params.group).toBe("slot");
});
