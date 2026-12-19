import { expect, test } from "vitest";

import { loadEpicsSearchParams } from "./search-params";

test("uses defaults when the URL has no epic filters", () => {
  expect(loadEpicsSearchParams({})).toEqual({ q: "" });
});

test("reads epic search from search params", () => {
  expect(loadEpicsSearchParams({ q: "portal" })).toEqual({ q: "portal" });
});
