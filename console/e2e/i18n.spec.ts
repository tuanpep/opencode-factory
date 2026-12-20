import { expect, test } from "@playwright/test";

test("persists locale in cookie after reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  // The language picker lives in the header's More menu.
  await page.getByRole("button", { name: "Thêm" }).click();
  await page.getByRole("menuitem", { name: "English" }).click();
  // Wait for the server action to set the cookie before reloading.
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("button", { name: "More" })).toBeVisible();
});

test("unsupported cookie falls back to Vietnamese", async ({
  page,
  context,
}) => {
  const baseURL = test.info().project.use.baseURL ?? "http://localhost:4202";
  await context.addCookies([{ name: "DX_LOCALE", value: "fr", url: baseURL }]);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
});
