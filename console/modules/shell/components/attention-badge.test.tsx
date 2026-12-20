import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { activeRuns, board, epics } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { AttentionBadge } from "./attention-badge";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.title = "";
  document.head.querySelector("link[data-attention-icon]")?.remove();
});

test("shows the count in the badge, the tab title, and the favicon", async () => {
  document.title = "Now | Factory Console";
  mockFactory({ board, "runs/active": activeRuns, epics });
  render(<AttentionBadge />);
  // A stuck run, a stopped epic, a pending approval, and a held child.
  await waitFor(() =>
    expect(screen.getByTestId("attention-count")).toHaveTextContent("4"),
  );
  expect(document.title).toBe("(4) Now | Factory Console");
  const icon = document.head.querySelector<HTMLLinkElement>(
    "link[data-attention-icon]",
  );
  expect(decodeURIComponent(icon?.href ?? "")).toContain("#e03131");
});

test("offers no notification toggle where the browser has none", async () => {
  mockFactory({
    board: { ...board, approvals: [] },
    "runs/active": [],
    epics: [],
  });
  render(<AttentionBadge />);
  await waitFor(() =>
    expect(screen.getByTestId("attention-count")).toHaveTextContent("0"),
  );
  expect(screen.queryByRole("button", { name: /notifications/i })).toBeNull();
  expect(document.title).toBe("");
});
