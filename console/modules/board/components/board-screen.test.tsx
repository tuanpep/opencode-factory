import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { board } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { filterCards } from "./board-columns";
import { BoardScreen } from "./board-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows the phase columns and hides canceled by default", async () => {
  mockFactory({ board });
  render(<BoardScreen />);
  const building = await screen.findByRole("group", { name: "Building" });
  expect(within(building).getByText("bd-1")).toBeInTheDocument();
  expect(
    within(building).getByRole("link", { name: /bd-1 Title of bd-1/ }),
  ).toHaveAttribute("href", "/issues/bd-1");
  expect(within(building).getByText("2 attempts")).toBeInTheDocument();
  expect(screen.getByText("4 open issues")).toBeInTheDocument();
  const planning = screen.getByRole("group", { name: "Planning" });
  expect(within(planning).getByText("Pending approval")).toBeInTheDocument();
  expect(within(building).queryByText("Moved")).toBeNull();
  const done = screen.getByRole("group", { name: "Done" });
  expect(within(done).queryByText("Pending approval")).toBeNull();
  expect(screen.queryByRole("group", { name: "Canceled" })).toBeNull();
});

test("shows canceled and filters from the URL", async () => {
  mockFactory({ board });
  render(<BoardScreen />, { search: "?canceled=true&q=frontend" });
  expect(
    await screen.findByRole("group", { name: "Canceled" }),
  ).toBeInTheDocument();
  expect(screen.getByText("bd-2")).toBeInTheDocument();
  expect(screen.queryByText("bd-1")).toBeNull();
});

test("renders Vietnamese labels", async () => {
  mockFactory({ board });
  render(<BoardScreen />, { locale: "vi" });
  expect(
    await screen.findByRole("group", { name: "Đang xây dựng" }),
  ).toBeInTheDocument();
});

test("filterCards matches id, title, and labels", () => {
  const cards = board.columns.planning;
  expect(filterCards(cards, "FRONT")).toHaveLength(1);
  expect(filterCards(cards, "zzz")).toHaveLength(0);
  expect(filterCards(cards, " ")).toHaveLength(1);
});

test("shows no-match copy when a filter hides every card in a column", async () => {
  mockFactory({ board });
  render(<BoardScreen />, { search: "?q=zzz" });
  const building = await screen.findByRole("group", { name: "Building" });
  expect(
    within(building).getByText("No matches in this column"),
  ).toBeInTheDocument();
  expect(screen.getByText(/Filtered by/)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Clear filter" }),
  ).toBeInTheDocument();
});
