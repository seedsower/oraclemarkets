import { defineConfig, devices } from "@playwright/test";

/**
 * Market page E2E (Chromium). Runs against a running app:
 *   E2E_BASE_URL=http://localhost:3000 pnpm --filter app e2e
 * The buy-flow specs need the dev server started with
 * NEXT_PUBLIC_DEV_WALLET_SECRET (a funded devnet test keypair) and E2E_BUY=1.
 * Screenshots land in test-results/screens (not compared: live data changes).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
