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

test("unlock with the terminal code, then approve from Now", async ({
  page,
}) => {
  await page.goto("/");
  const chip = page.getByTestId("lock-chip");
  await expect(chip).toHaveAttribute("data-state", "locked");
  const group = page.getByRole("group", { name: "Quyết định bd-5" });
  await expect(group.getByRole("button", { name: "Duyệt" })).toBeDisabled();

  // A wrong code shows the attempts left.
  await chip.click();
  const code = page.getByLabel(/Mã từ terminal/);
  await code.fill("WRONG123");
  await page.getByRole("button", { name: "Mở khóa", exact: true }).click();
  await expect(page.getByTestId("unlock-error")).toContainText("Sai mã");

  // The right code opens the session; the secret is an HttpOnly cookie, the CSRF token stays in memory.
  await code.fill("ABCD2345");
  await page.getByRole("button", { name: "Mở khóa", exact: true }).click();
  await expect(chip).toHaveAttribute("data-state", "unlocked");
  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name === "factory_approver");
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Strict");
  expect(session?.path).toBe("/api/factory");
  expect(await page.evaluate(() => document.cookie)).not.toContain(
    "factory_approver",
  );
  expect(
    await page.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
      ]),
    ),
  ).not.toContain("e2e-csrf");

  // Typing the issue ID is required before the decision goes out.
  await group.getByRole("button", { name: "Duyệt", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Duyệt bd-5" });
  const confirm = dialog.getByRole("button", { name: "Duyệt", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Gõ bd-5/).fill("bd-5");
  await confirm.click();
  // The decision applies and the live stream drops bd-5 from Now, which also closes its dialog.
  await expect(
    page.getByRole("group", { name: "Quyết định bd-5" }),
  ).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});
