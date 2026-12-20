import { beforeEach, expect, test, vi } from "vitest";

const redirect = vi.fn();
vi.mock("next/navigation", () => ({ redirect }));

beforeEach(() => redirect.mockClear());

test("/board redirects to /flow", async () => {
  const { default: Page } = await import("./board/page");
  Page();
  expect(redirect).toHaveBeenCalledWith("/flow");
});

test("/epics redirects to /flow", async () => {
  const { default: Page } = await import("./epics/page");
  Page();
  expect(redirect).toHaveBeenCalledWith("/flow");
});
