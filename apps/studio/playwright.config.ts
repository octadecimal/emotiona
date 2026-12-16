import { defineConfig, devices } from "@playwright/test";
import type { ReporterDescription } from "@playwright/test";

const studioPort = Number(process.env.EMOTIONA_E2E_STUDIO_PORT ?? 44177);
const apiPort = Number(process.env.EMOTIONA_E2E_API_PORT ?? 44178);
const url = `http://127.0.0.1:${studioPort}`;
const apiAddress = `127.0.0.1:${apiPort}`;

const dataDir = process.env.EMOTIONA_DATA_DIR;
const staticDir = process.env.EMOTIONA_E2E_STATIC_DIR;
const apiBinary = process.env.EMOTIONA_E2E_API_BIN;
const member = process.env.EMOTIONA_E2E_AUTH_FILE;
const list = process.argv.includes("--list");
if (!list && (!dataDir || !staticDir || !apiBinary || !member)) {
  throw new Error(
    "The Studio E2E needs a built API, Studio files and test accounts. Run it with `corepack pnpm nx run studio:e2e` (node e2e/run.ts), not Playwright directly.",
  );
}

// In CI a failed test is retried once. One that then passes is "flaky": the run
// stays green, the github reporter annotates it as a warning and run.ts lists it
// in the job summary from the JSON report. A test that fails every attempt still
// fails the run. Locally nothing is retried and Playwright's own reporter runs.
const jsonReport = process.env.EMOTIONA_E2E_JSON_REPORT;
const manifest = process.env.EMOTIONA_E2E_MANIFEST;
const ciReporters: ReporterDescription[] = [
  ["list"],
  ["github"],
  ...(jsonReport
    ? [["json", { outputFile: jsonReport }] as ReporterDescription]
    : []),
];
const reporters: ReporterDescription[] = process.env.CI
  ? ciReporters
  : [["list"]];
if (manifest) reporters.push(["./e2e/manifest.ts", { path: manifest, list }]);

export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  ...(process.env.CI || manifest ? { reporter: reporters } : {}),
  webServer:
    list || !dataDir || !staticDir || !apiBinary
      ? []
      : [
          {
            name: "Studio API",
            command: JSON.stringify(apiBinary),
            cwd: "../..",
            // Desktop and phone live runs may overlap on two-core CI runners.
            env: {
              EMOTIONA_ADDR: apiAddress,
              EMOTIONA_MAX_RUNS: "4",
              EMOTIONA_DATA_DIR: dataDir,
              EMOTIONA_STATIC_DIR: staticDir,
              // The existing loopback opt-in mounts jobs for the real optimizer journey.
              EMOTIONA_GENERATION_DRIVER: "seed-stub-v1",
            },
            // The API writes this line only after successfully binding the socket.
            wait: { stderr: /Emotiona API listening on 127\.0\.0\.1:\d+/ },
            timeout: 60_000,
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
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      testIgnore: /auth\.setup\.ts/,
      dependencies: ["setup"],
      use: {
        ...devices["Desktop Chrome"],
        ...(member ? { storageState: member } : {}),
      },
    },
    {
      name: "narrow-phone",
      testIgnore: /auth\.setup\.ts/,
      dependencies: ["setup"],
      use: {
        ...devices["iPhone SE"],
        defaultBrowserType: "chromium",
        reducedMotion: "reduce",
        viewport: { width: 320, height: 640 },
        ...(member ? { storageState: member } : {}),
      },
    },
  ],
});
