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
  expect(screen.getByText("triage to planning")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "run-20261219090000-abc123" }),
  ).toBeInTheDocument();
  expect(screen.getAllByText(/factory approve/).length).toBeGreaterThan(0);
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
  expect(screen.getAllByText("Nothing recorded.")).toHaveLength(2);
});
