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

test("renders the existing panels without proof or recovery counts from an older server", async () => {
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
  expect(
    screen.queryByRole("region", { name: "Bug fix proof checks" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("region", { name: "Operational recovery" }),
  ).not.toBeInTheDocument();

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

const qualification = {
  qualified: 12345,
  needsRework: 3,
  unverified: 4,
  blocked: 2,
};

test("shows proof checks for the selected range even without runs", async () => {
  mockFactory({
    "stats?since=30d&by=phase": { ...statsEmpty, qualification },
    "stats?since=30d&by=day": { ...statsEmpty, by: "day", qualification },
  });
  render(<InsightsScreen />, { search: "range=30d" });

  const proof = await screen.findByRole("region", {
    name: "Bug fix proof checks",
  });
  expect(proof).toHaveTextContent(
    "Checks made on attempts to move from Building to Review.",
  );
  expect(within(proof).getByText("12,345")).toBeInTheDocument();
  expect(within(proof).getByText("3")).toBeInTheDocument();
  expect(within(proof).getByText("4")).toBeInTheDocument();
  expect(proof).toHaveTextContent(
    "Of these checks, 2 blocked the move. Shadow checks count but never block.",
  );
  expect(screen.getByText("No runs in this range.")).toBeInTheDocument();
});

test("localizes proof counts and distinguishes zero blocks from missing data", async () => {
  mockFactory({
    ...routes,
    "stats?since=7d&by=phase": {
      ...statsByPhase,
      qualification: { ...qualification, blocked: 0 },
    },
  });
  render(<InsightsScreen />, { locale: "vi" });

  const proof = await screen.findByRole("region", {
    name: "Kiểm tra bằng chứng sửa bug",
  });
  expect(within(proof).getByText("Đạt yêu cầu")).toBeInTheDocument();
  expect(within(proof).getByText("Cần làm lại")).toBeInTheDocument();
  expect(within(proof).getByText("Chưa xác minh")).toBeInTheDocument();
  expect(within(proof).getByText("12.345")).toBeInTheDocument();
  expect(proof).toHaveTextContent(
    "Trong số này, 0 lượt đã chặn việc chuyển sang review. Chế độ shadow vẫn ghi nhận kết quả nhưng không chặn.",
  );
});

test("localizes operational recovery and separates unresolved episodes from incomplete runs", async () => {
  mockFactory({
    ...routes,
    "stats?since=7d&by=phase": {
      ...statsByPhase,
      recovery: {
        incompleteRuns: 1234,
        byCause: [
          {
            cause: "timeout",
            unresolved: 1,
            recoverySeconds: {
              count: 2,
              totalSeconds: 540,
              p50: 120,
              p90: 420,
            },
          },
          {
            cause: "integrity",
            unresolved: 3,
            recoverySeconds: {
              count: 0,
              totalSeconds: 0,
              p50: null,
              p90: null,
            },
          },
        ],
      },
    },
  });
  render(<InsightsScreen />, { locale: "vi" });
  const recovery = await screen.findByRole("region", {
    name: "Phục hồi sau lỗi",
  });
  expect(recovery).toHaveTextContent(
    "Hết thời gian: 2 lượt đã phục hồi, 1 lượt chưa phục hồi",
  );
  expect(recovery).toHaveTextContent("Tổng 9m 0s, trung vị 2m 0s, p90 7m 0s");
  expect(recovery).toHaveTextContent(
    "Vi phạm tính toàn vẹn: 0 lượt đã phục hồi, 3 lượt chưa phục hồi",
  );
  expect(recovery).toHaveTextContent("1.234 lượt chạy không đủ dữ liệu");
  expect(recovery).not.toHaveTextContent("Tổng 0s");
});

test("shows incomplete recovery evidence even without chartable runs", async () => {
  mockFactory({
    "stats?since=7d&by=phase": {
      ...statsEmpty,
      recovery: { incompleteRuns: 2, byCause: [] },
    },
    "stats?since=7d&by=day": { ...statsEmpty, by: "day" },
  });
  render(<InsightsScreen />);
  expect(
    await screen.findByRole("region", { name: "Operational recovery" }),
  ).toHaveTextContent("2 runs with incomplete evidence");
  expect(screen.getByText("No runs in this range.")).toBeInTheDocument();
});
