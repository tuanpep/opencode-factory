import { cleanup, screen, within } from "@testing-library/react";
import type { EpicSummary, ShipState } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { capacity, epics } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { ShipScreen } from "./ship-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ship = (extra: Partial<ShipState>): ShipState => ({
  status: "open",
  remote: "origin",
  branch: "epic/bd-100",
  base: "main",
  updatedAt: new Date().toISOString(),
  pr: { number: 7, url: "https://github.com/a/b/pull/7" },
  ...extra,
});

const epicWith = (name: string, state: ShipState): EpicSummary => ({
  ...epics[0]!,
  state: {
    ...epics[0]!.state,
    epic: name,
    title: `Title ${name}`,
    ship: state,
  },
});

const row = async (name: string) =>
  within(
    (await screen.findAllByTestId("ship-row")).find(
      (el) => el.getAttribute("data-epic") === name,
    )!,
  );

test("shows auto-merge with the method and a link to the pull request", async () => {
  mockFactory({
    epics: [
      epicWith(
        "e1",
        ship({ status: "auto-merge", autoMerge: "squash", checks: "passing" }),
      ),
    ],
  });
  render(<ShipScreen />);
  const r = await row("e1");
  expect(r.getByTestId("auto-merge")).toHaveTextContent("Auto-merge (squash)");
  expect(r.getByRole("link", { name: "Pull request #7" })).toHaveAttribute(
    "href",
    "https://github.com/a/b/pull/7",
  );
  expect(r.getByText("Checks passing")).toBeInTheDocument();
});

test("lists failing checks with safe links only", async () => {
  mockFactory({
    epics: [
      epicWith(
        "e2",
        ship({
          checks: "failing",
          failing: [
            { name: "unit", url: "https://ci.example/run/1" },
            { name: "evil", url: "javascript:alert(1)" },
          ],
        }),
      ),
    ],
  });
  render(<ShipScreen />);
  const r = await row("e2");
  const list = r.getByTestId("failing-checks");
  expect(within(list).getByRole("link", { name: "unit" })).toHaveAttribute(
    "href",
    "https://ci.example/run/1",
  );
  expect(within(list).queryByRole("link", { name: "evil" })).toBeNull();
  expect(within(list).getByText("evil")).toBeInTheDocument();
  expect(r.getByText("Checks failing")).toBeInTheDocument();
});

test("flags a conflict, behind, a base check, and a fix round", async () => {
  mockFactory({
    epics: [
      epicWith(
        "e3",
        ship({
          status: "fixing",
          conflict: true,
          behind: true,
          baseCheck: "<b>npm test</b> failed",
          fixRounds: 2,
          fixIssue: "bd-200",
        }),
      ),
    ],
    capacity,
  });
  render(<ShipScreen />);
  const r = await row("e3");
  expect(r.getByText("Conflict")).toBeInTheDocument();
  expect(r.getByText("Behind its base")).toBeInTheDocument();
  expect(r.getByText("Fails after merging its base")).toBeInTheDocument();
  expect(await r.findByText("Fix round 2 / 2")).toBeInTheDocument();
  expect(r.getByRole("link", { name: "bd-200" })).toHaveAttribute(
    "href",
    "/issues/bd-200",
  );
  // The base-check tail is text, not markup.
  expect(r.getByText("<b>npm test</b> failed").tagName).toBe("PRE");
});

test("says so when no epic has opened a pull request", async () => {
  mockFactory({ epics });
  render(<ShipScreen />);
  expect(
    await screen.findByText("No epic has opened a pull request."),
  ).toBeInTheDocument();
});
