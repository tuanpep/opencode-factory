import { expect, test } from "vitest";

import { loadBoardSearchParams } from "./search-params";

test("uses defaults when the URL has no board filters", () => {
  expect(loadBoardSearchParams({})).toEqual({ q: "", canceled: false });
});

test("reads board filters from search params", () => {
  expect(loadBoardSearchParams({ q: "portal", canceled: "true" })).toEqual({
    q: "portal",
    canceled: true,
  });
});
