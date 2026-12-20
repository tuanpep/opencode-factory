import { expect, test } from "@playwright/test";

// The smoke test runs against e2e/mock-factory-server.mjs, so no live factory serve is needed.
// The locale is Vietnamese (see playwright.config.ts).
const SCREENS: { path: string; heading: string }[] = [
  { path: "/", heading: "Hiện tại" },
  { path: "/flow", heading: "Luồng việc" },
  { path: "/runs", heading: "Lượt chạy" },
  { path: "/ship", heading: "Phát hành" },
  { path: "/insights", heading: "Thống kê" },
  { path: "/activity", heading: "Hoạt động" },
];

test("renders the shell with the six destinations", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Chính" });
  await expect(nav).toBeVisible();
  for (const name of [
    "Hiện tại",
    "Luồng việc",
    "Lượt chạy",
    "Phát hành",
    "Thống kê",
    "Hoạt động",
  ])
    await expect(nav.getByRole("link", { name })).toBeVisible();
  await expect(
    nav.getByRole("link", { name: "Bảng", exact: true }),
  ).toHaveCount(0);
});

for (const screen of SCREENS) {
  test(`opens ${screen.path}`, async ({ page }) => {
    await page.goto(screen.path);
    await expect(
      page.getByRole("heading", { level: 1, name: screen.heading }),
    ).toBeVisible();
    // Data came from the mock: no error notice is showing.
    await expect(page.locator(".mantine-Alert-root")).toHaveCount(0);
  });
}

test("Now lists what needs a person and the live agent", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("running-row")).toBeVisible();
  await expect(page.locator('[data-attention="stuck"]')).toBeVisible();
  await expect(page.getByTestId("capacity-strip")).toBeVisible();
});

test("a run opens as a trace with its spans", async ({ page }) => {
  await page.goto("/runs/run-20261219100000-def456");
  const trace = page.getByRole("list", { name: "Trace" });
  await expect(trace.getByRole("button")).toHaveCount(4);
  await trace.getByRole("button", { name: /^bash/ }).click();
  await expect(page.getByTestId("span-detail")).toContainText("npm test");
});

test("Flow shows the pipeline lanes and old routes redirect to it", async ({
  page,
}) => {
  await page.goto("/flow");
  await expect(page.locator('[data-lane="building"]')).toBeVisible();
  await page.goto("/board");
  await expect(page).toHaveURL(/\/flow$/);
  await page.goto("/epics");
  await expect(page).toHaveURL(/\/flow$/);
});

test("an epic shows its waves and Ship shows its pull request", async ({
  page,
}) => {
  await page.goto("/epics/bd-100");
  await expect(page.locator('[data-wave="1"]')).toBeVisible();
  await expect(page.getByTestId("wave-node").first()).toBeVisible();
  await page.goto("/ship");
  await expect(page.getByTestId("ship-row")).toBeVisible();
});
