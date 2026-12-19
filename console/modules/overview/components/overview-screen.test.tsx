import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { render } from "@/test-utils/render";
import { activeRuns, board, epics, runs } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";

import { OverviewScreen } from "./overview-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows KPIs, alerts, waiting items, and running agents", async () => {
  mockFactory({
    board,
    "runs/active": activeRuns,
    epics,
    "runs?limit=200": runs,
  });
  render(<OverviewScreen />);

  expect(
    await screen.findByRole("alert", { name: /needs attention/i }),
  ).toBeInTheDocument();
  expect(screen.getByText(/Run for bd-3 is stuck/)).toBeInTheDocument();
  expect(screen.getByText(/Epic bd-100 stopped/)).toBeInTheDocument();
  expect(
    document.querySelector('[data-kpi="Waiting for you"]'),
  ).toHaveTextContent("2");
  expect(
    document.querySelector('[data-kpi="Agents running"]'),
  ).toHaveTextContent("1");
  expect(document.querySelector('[data-kpi="Open issues"]')).toHaveTextContent(
    "4",
  );
  expect(document.querySelector('[data-kpi="Cost today"]')).toHaveTextContent(
    "$0.42",
  );
  expect(screen.getByRole("link", { name: "View board" })).toHaveAttribute(
    "href",
    "/board",
  );
  expect(
    screen
      .getAllByRole("link", { name: "View runs" })
      .map((a) => a.getAttribute("href")),
  ).toEqual(expect.arrayContaining(["/runs", "/runs"]));
  expect(screen.getByText("Touches a guarded path")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "All epics" })).toHaveAttribute(
    "href",
    "/epics",
  );
  expect(screen.getByRole("link", { name: /Building 2/ })).toHaveAttribute(
    "href",
    "/board",
  );
  expect(
    screen
      .getAllByRole("link", { name: "bd-3" })
      .map((a) => a.getAttribute("href")),
  ).toContain("/issues/bd-3");
  expect(
    screen
      .getAllByRole("link", { name: "run-20261219100000-def456" })
      .map((a) => a.getAttribute("href")),
  ).toEqual(
    expect.arrayContaining([
      "/runs/run-20261219100000-def456",
      "/runs/run-20261219100000-def456",
    ]),
  );
  expect(screen.queryByRole("button", { name: /approve|reject/i })).toBeNull();
  expect(screen.getByRole("link", { name: "All runs" })).toHaveAttribute(
    "href",
    "/runs",
  );
  expect(screen.getByRole("link", { name: "Open board" })).toHaveAttribute(
    "href",
    "/board",
  );
});

test("shows an error when factory serve is not reachable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "x", code: "unreachable" }), {
          status: 502,
        }),
    ),
  );
  render(<OverviewScreen />);
  expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(
    "factory serve is not reachable",
  );
});
