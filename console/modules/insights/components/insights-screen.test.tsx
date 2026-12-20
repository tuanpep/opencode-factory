import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { statsByDay, statsByPhase, statsEmpty } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { InsightsScreen } from "./insights-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const routes = {
  "stats?since=7d&by=phase": statsByPhase,
  "stats?since=7d&by=day": statsByDay,
};

const panel = (id: string) =>
  within(document.querySelector(`[data-panel="${id}"]`) as HTMLElement);

test("renders every panel from the stats fixture", async () => {
  mockFactory(routes);
  render(<InsightsScreen />);
  await screen.findByRole("region", { name: "Cost and tokens" });
  for (const name of [
    "Cost and tokens",
    "Run outcomes by phase",
    "Duration by phase",
    "Attempts and rework",
    "Lead time and waiting for a person",
    "Waiting for a person by gate",
    "Tool errors",
  ])
    expect(screen.getByRole("region", { name })).toBeInTheDocument();

  const cost = panel("cost");
  expect(cost.getByText("$3.00")).toBeInTheDocument();
  expect(cost.getByTestId("cost-by-phase")).toHaveTextContent(
    "Building: $2.00",
  );

  const outcomes = panel("outcomes");
  expect(
    outcomes.getByRole("link", { name: "Building: 10 runs" }),
  ).toHaveAttribute("href", "/runs?view=table&phase=building");

  const durations = panel("durations");
  expect(durations.getByText("5m 0s")).toBeInTheDocument();
  expect(durations.getByText("15m 0s")).toBeInTheDocument();

  const attempts = panel("attempts");
  expect(attempts.getByText("1.75")).toBeInTheDocument();
  expect(attempts.getByText("25%")).toBeInTheDocument();
  expect(
    within(attempts.getByTestId("top-attempts")).getByRole("link", {
      name: "bd-1",
    }),
  ).toHaveAttribute("href", "/issues/bd-1");
  expect(
    within(attempts.getByTestId("rework-issues")).getByRole("link", {
      name: "bd-1",
    }),
  ).toBeInTheDocument();

  const lead = panel("lead");
  expect(lead.getByText("2h 0m")).toBeInTheDocument();
  expect(lead.getByTestId("pending-approvals")).toHaveTextContent(
    "1 approval is waiting now",
  );
  expect(lead.getByText("40m 0s")).toBeInTheDocument();

  const gates = panel("gates");
  expect(gates.getByTestId("gate-waits")).toHaveTextContent(
    "Intake to planning: median 10m 0s, p90 30m 0s over 2 approvals",
  );
  expect(gates.getByTestId("gate-waits")).toHaveTextContent(
    "Plan approval: median 1h 0m, p90 1h 0m over 1 approval",
  );
  expect(cost.getByTestId("cost-matrix")).toHaveTextContent(
    "Cost by day and phase",
  );

  const tools = panel("tools");
  expect(tools.getByText("5%")).toBeInTheDocument();
  expect(tools.getByTestId("tool-errors")).toHaveTextContent(
    "Building: 8 errors in 80 calls",
  );
});

test("uses the range from the URL", async () => {
  mockFactory({
    "stats?since=30d&by=phase": statsByPhase,
    "stats?since=30d&by=day": statsByDay,
  });
  render(<InsightsScreen />, { search: "range=30d" });
  expect(
    await screen.findByRole("region", { name: "Tool errors" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
});

test("says so when the range holds no runs", async () => {
  mockFactory({
    "stats?since=7d&by=phase": statsEmpty,
    "stats?since=7d&by=day": { ...statsEmpty, by: "day" },
  });
  render(<InsightsScreen />);
  expect(await screen.findByText("No runs in this range.")).toBeInTheDocument();
  expect(screen.queryByRole("region")).toBeNull();
});
