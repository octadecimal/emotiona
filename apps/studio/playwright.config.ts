import { defineConfig, devices } from "@playwright/test";

const studioPort = Number(process.env.EMOTIONA_E2E_STUDIO_PORT ?? 44177);
const apiPort = Number(process.env.EMOTIONA_E2E_API_PORT ?? 44178);
const url = `http://127.0.0.1:${studioPort}`;
const apiAddress = `127.0.0.1:${apiPort}`;

export default defineConfig({
  testDir: "./e2e",
  webServer: [
    {
      name: "Studio API",
      command: "cargo run --locked --release -p emotiona-api",
      cwd: "../..",
      // Desktop and phone live runs may overlap on two-core CI runners.
      env: { EMOTIONA_ADDR: apiAddress, EMOTIONA_MAX_RUNS: "4" },
      // The API writes this line only after successfully binding the socket.
      wait: { stderr: /Emotiona API listening on 127\.0\.0\.1:\d+/ },
      timeout: 600_000,
    },
    {
      name: "Studio Vite",
      command: `corepack pnpm exec vite --host 127.0.0.1 --port ${studioPort} --strictPort`,
      env: { EMOTIONA_API_ORIGIN: `http://${apiAddress}` },
      url,
    },
  ],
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
