import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4284';
const manifest = process.env.SCENARIA_E2E_MANIFEST;
export default defineConfig({
  testDir: './tests/browser',
  // Leave time for scene rendering on software-only CI runners.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  ...(manifest && {
    reporter: [
      ['list'],
      ['./tests/browser-manifest.ts', { manifest, list: process.argv.includes('--list') }],
    ],
  }),
  use: { baseURL },
  webServer: {
    command: 'npm run preview -- --port 4284',
    url: baseURL,
  },
});
