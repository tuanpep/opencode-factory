import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: "http://localhost:4203",
    trace: "on-first-retry",
    storageState: {
      cookies: [
        {
          name: "DX_LOCALE",
          value: "vi",
          domain: "localhost",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Optional: run an already installed Chromium instead of the one Playwright downloads.
        ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
              },
            }
          : {}),
      },
    },
  ],
  // The smoke test needs no live factory serve: a mock answers /api/v1, and the console runs in production on its own port.
  webServer: [
    {
      command: "node e2e/mock-factory-server.mjs 4478",
      port: 4478,
      // E2E_REUSE=1 reuses servers you started yourself, to skip the build while iterating.
      reuseExistingServer: process.env.E2E_REUSE === "1",
      timeout: 15_000,
    },
    {
      command: "npm run build && npx next start -p 4203",
      url: "http://localhost:4203",
      // E2E_REUSE=1 reuses servers you started yourself, to skip the build while iterating.
      reuseExistingServer: process.env.E2E_REUSE === "1",
      timeout: 240_000,
      env: {
        NODE_ENV: "production",
        FACTORY_URL: "http://127.0.0.1:4478",
        FACTORY_TOKEN: "e2e-token-0001",
      },
    },
  ],
});
