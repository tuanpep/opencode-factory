import { cleanup, screen, within } from "@testing-library/react";
import type { EpicView } from "opencode-factory/api";
import { afterEach, expect, test } from "vitest";

import { epic } from "@/test-utils/fixtures";
import { render } from "@/test-utils/render";

import { EpicWaves } from "./epic-waves";

afterEach(cleanup);

const state = epic.state!;
const base = state.children["bd-101"]!;

const view = (children: EpicView["rows"], extra = {}): EpicView => ({
  ...epic,
  rows: children,
  state: { ...state, ...extra },
});

test("lays children out by wave with a guard hold shown as text", () => {
  render(<EpicWaves view={epic} />);
  const waves = screen.getAllByRole("group");
  expect(waves.map((w) => w.getAttribute("data-wave"))).toEqual(["1", "2"]);
  const held = within(waves[0]!).getByTestId("wave-node");
  expect(held).toHaveAttribute("data-child", "bd-101");
  expect(within(held).getByTestId("hold")).toHaveTextContent(
    "Held for approval",
  );
  expect(within(held).getByTestId("hold")).toHaveTextContent(
    "Touches a guarded path",
  );
  expect(within(waves[1]!).getByText("After bd-101")).toBeInTheDocument();
  expect(screen.getByTestId("merge-queue")).toHaveTextContent("bd-101");
  expect(screen.getByTestId("merge-queue")).toHaveTextContent(
    "merge into epic/bd-100",
  );
});

test("a retrying hold shows when Factory will retry it", () => {
  const retrying = {
    ...base,
    hold: "Beads is busy",
    holdKind: "failure" as const,
    holdRetry: true,
    holdRetries: 1,
    heldAt: new Date().toISOString(),
  };
  render(
    <EpicWaves
      view={view([{ ...epic.rows[0]!, child: retrying }, epic.rows[1]!])}
    />,
  );
  const node = screen.getAllByTestId("wave-node")[0]!;
  expect(node).toHaveAttribute("data-status", "held-retrying");
  expect(within(node).getByTestId("hold-retry")).toHaveTextContent(
    /Factory retries at/,
  );
});

test("a used-up retry hold says a person must release it", () => {
  const spent = {
    ...base,
    hold: "Beads is busy",
    holdRetry: true,
    holdRetries: 3,
    heldAt: new Date().toISOString(),
  };
  render(<EpicWaves view={view([{ ...epic.rows[0]!, child: spent }])} />);
  expect(screen.getByTestId("hold-retry")).toHaveTextContent("Retries used up");
});

test("marks the child that fixes the pull request", () => {
  render(
    <EpicWaves
      view={view(epic.rows, {
        shipFix: { issue: "bd-102", kind: "checks", round: 2 },
      })}
    />,
  );
  const node = screen
    .getAllByTestId("wave-node")
    .find((n) => n.getAttribute("data-child") === "bd-102")!;
  expect(within(node).getByTestId("ship-fix")).toHaveTextContent(
    "Fixing the pull request, round 2",
  );
});

test("says so when the epic has no children", () => {
  render(<EpicWaves view={view([])} />);
  expect(screen.getByText("This epic has no children.")).toBeInTheDocument();
});
