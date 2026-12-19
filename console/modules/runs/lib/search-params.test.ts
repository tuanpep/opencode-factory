import { expect, test } from "vitest";

import { loadRunsSearchParams } from "./search-params";

test("uses an empty issue filter when the URL has none", () => {
  expect(loadRunsSearchParams({})).toEqual({ issue: "" });
});

test("reads the issue filter from search params", () => {
  expect(loadRunsSearchParams({ issue: "bd-3" })).toEqual({ issue: "bd-3" });
});
