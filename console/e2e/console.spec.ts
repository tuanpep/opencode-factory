import { expect, test } from "@playwright/test";

// A smoke test that needs no live factory serve: the shell renders and shows the unreachable state.
test("renders the shell and the navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Chính" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Bảng" })).toBeVisible();
});
