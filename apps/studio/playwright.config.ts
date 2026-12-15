import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:4177";

export default defineConfig({
  testDir: "./e2e",
  webServer: {
    command:
      "corepack pnpm exec vite --host 127.0.0.1 --port 4177 --strictPort",
    url,
  },
  use: {
    baseURL: url,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "narrow-phone",
      use: {
        ...devices["iPhone SE"],
        defaultBrowserType: "chromium",
        reducedMotion: "reduce",
        viewport: { width: 320, height: 640 },
      },
    },
  ],
});
