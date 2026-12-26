import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const port = process.env.MECHANARIA_CLIENT_E2E_PORT ?? "5274";
// Where the tests of a round start the server. They read it here too.
process.env.MECHANARIA_SERVER_E2E_PORT ??= "5275";
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices["Desktop Chrome"],
    baseURL: url,
    // The size of the scene, so that one pixel of the page is one of the scene.
    viewport: { width: 1600, height: 900 },
  },
  webServer: {
    command: "vite",
    env: {
      MECHANARIA_CLIENT_PORT: port,
      MECHANARIA_SERVER_PORT: process.env.MECHANARIA_SERVER_E2E_PORT,
    },
    url,
  },
});
