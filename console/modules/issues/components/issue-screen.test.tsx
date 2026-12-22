import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { issue } from "@/test-utils/fixtures";
import { render } from "@/test-utils/render";

import { IssueDetails } from "./issue-screen";

afterEach(cleanup);

test("shows the timeline, a read-only approval, and the plan and diff as text", () => {
  const { container } = render(<IssueDetails view={issue} />);
  expect(
    screen.getByRole("heading", { name: /bd-2 Add a login page/ }),
  ).toBeInTheDocument();
  expect(screen.getByText("Triage to Planning")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "run-20261219090000-abc123" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /approve|reject/i })).toBeNull();

  expect(
    screen.getByText("<img src=x onerror=alert(1)> plan text"),
  ).toBeInTheDocument();
  expect(container.querySelector("img")).toBeNull();
  expect(screen.getByText(/diff --git/)).toBeInTheDocument();
});

test("shows empty states and problems", () => {
  render(
    <IssueDetails
      view={{
        ...issue,
        events: [],
        runs: [],
        approvals: [],
        plan: undefined,
        diff: undefined,
        problems: ["Beads is down"],
      }}
    />,
  );
  expect(screen.getByText("No events yet.")).toBeInTheDocument();
  expect(screen.getByText("Beads is down")).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Plan" })).toBeNull();
  expect(screen.queryByRole("tab", { name: "Diff" })).toBeNull();
});

test("shows approval and proof decisions separately from review rework", () => {
  const { container } = render(
    <IssueDetails
      view={{
        ...issue,
        approvals: [],
        events: [
          {
            issue: "bd-2",
            phase: "planning",
            outcome: "advance",
            to: "building",
            status: "pending",
            approval: "plan-id",
          },
          {
            issue: "bd-2",
            phase: "planning",
            outcome: "advance",
            status: "rejected",
            approval: "plan-id",
          },
          {
            issue: "bd-2",
            station: "qualification",
            mode: "enforce",
            verdict: "unverified",
            blocked: true,
          },
          {
            issue: "bd-2",
            station: "qualification",
            mode: "shadow",
            verdict: "needsRework",
            blocked: false,
          },
          {
            issue: "bd-2",
            station: "approval",
            explanation: {
              rule: "approval-required",
              decision: "not-granted",
              phase: "review",
              outcome: "approve",
              evidence: { kind: "approval-prompt", resource: "review:approve" },
            },
          },
          {
            issue: "bd-2",
            station: "approval",
            status: "failed",
            approval: "apply-id",
            explanation: {
              rule: "approval-required",
              decision: "apply-failed",
              phase: "planning",
              outcome: "advance",
              evidence: { kind: "approval", id: "apply-id" },
            },
          },
          {
            issue: "bd-2",
            phase: "review",
            outcome: "request-changes",
            to: "building",
            source: "factory_record_review_verdict",
            blocking: ["<i>Coupon total is wrong</i>"],
          },
        ],
      }}
    />,
  );
  for (const title of [
    "Approval pending",
    "Approval rejected",
    "Bug proof blocked the handoff",
    "Advisory bug proof check",
    "Approval not granted",
    "Approval could not be applied",
  ]) {
    expect(screen.getByText(title)).toBeInTheDocument();
  }
  expect(screen.getByText("Review to Building")).toBeInTheDocument();
  expect(screen.getByText("Reviewer’s blocking findings")).toBeInTheDocument();
  expect(screen.getAllByText(/Evidence: plan-id/)).toHaveLength(2);
  expect(screen.getByText(/Evidence: review:approve/)).toBeInTheDocument();
  expect(screen.getByText("<i>Coupon total is wrong</i>")).toBeInTheDocument();
  expect(container.querySelector("i")).toBeNull();
  expect(screen.queryByText(/Planning to Building|- to -/)).toBeNull();
});

test("localizes advisory proof and its verdict in Vietnamese", () => {
  render(
    <IssueDetails
      view={{
        ...issue,
        approvals: [],
        events: [
          {
            issue: "bd-2",
            station: "qualification",
            mode: "shadow",
            verdict: "unverified",
            blocked: false,
          },
        ],
      }}
    />,
    { locale: "vi" },
  );
  expect(
    screen.getByText("Kiểm tra bằng chứng để tham khảo"),
  ).toBeInTheDocument();
  expect(screen.getByText(/Chưa xác minh được bằng chứng/)).toBeInTheDocument();
});
