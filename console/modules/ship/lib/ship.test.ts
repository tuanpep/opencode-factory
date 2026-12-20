import { expect, test } from "vitest";

import { epics } from "@/test-utils/fixtures";

import { checksTone, safeHttpUrl, shipRows } from "./ship";

const withShip = (epic: string, ship: object, at = "2026-12-19T10:00:00Z") => ({
  ...epics[0]!,
  state: {
    ...epics[0]!.state,
    epic,
    ship: {
      status: "open",
      remote: "origin",
      branch: "b",
      base: "main",
      updatedAt: at,
      ...ship,
    },
  },
});

test("lists epics with a ship state, open ones first, newest read first", () => {
  const rows = shipRows([
    epics[0]!,
    withShip("e-merged", { status: "merged" }, "2026-12-19T12:00:00Z") as never,
    withShip("e-old", {}, "2026-12-19T09:00:00Z") as never,
    withShip("e-new", {}, "2026-12-19T11:00:00Z") as never,
  ]);
  expect(rows.map((row) => row.epic)).toEqual(["e-new", "e-old", "e-merged"]);
});

test("only http and https links are followed", () => {
  expect(safeHttpUrl("https://github.com/a/b/pull/1")).toBe(
    "https://github.com/a/b/pull/1",
  );
  expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
  expect(safeHttpUrl("data:text/html,x")).toBeUndefined();
  expect(safeHttpUrl("not a url")).toBeUndefined();
  expect(safeHttpUrl(undefined)).toBeUndefined();
});

test("checks have a tone", () => {
  expect(checksTone("passing")).toBe("success");
  expect(checksTone("failing")).toBe("danger");
  expect(checksTone("pending")).toBe("warning");
  expect(checksTone(undefined)).toBe("neutral");
});
