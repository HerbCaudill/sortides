import { defineConfig, devices } from "@playwright/test"

/** Exercise app updates against a production build with a real service worker. */
export default defineConfig({
  testDir: "./e2e/pwa",
  use: { baseURL: "http://127.0.0.1:4189", trace: "on-first-retry" },
  projects: [{ name: "production-chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm build && pnpm preview --host 127.0.0.1 --port 4189 --strictPort",
    url: "http://127.0.0.1:4189",
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
