import { defineConfig } from "vitest/config";

// For the libraries that use React: their tests run in a stand-in for the browser.
export default defineConfig({
  test: {
    // The React testing library clears the page after each test through these.
    globals: true,
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: "browser",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
        },
      },
      // The studio's server folder runs in Node.
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["server/**/*.test.ts"],
        },
      },
    ],
  },
});
