import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

// `.test.ts` suites that touch DOM, Web Storage, or Web Audio globals and need jsdom.
const jsdomTsTests = [
  "src/generation/live-state.test.ts",
  "src/install-manifest.test.ts",
  "src/playback/success-chime.test.ts",
  "src/preferences/motion.test.ts",
  "src/preferences/sound-engine.test.ts",
  "src/preferences/store.test.ts",
  "src/reels/draft/draft-contract.test.ts",
  "src/release-history/snapshot.test.ts",
  "src/showcase/handoff.test.ts",
  "src/studio-preview/evolution-timeline.test.ts",
  "src/studio-preview/reel-weighting.test.ts",
  "src/tour-v1/catalog.test.ts",
];

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      testTimeout: 15_000,
      projects: [
        {
          extends: true,
          test: {
            name: "node",
            environment: "node",
            include: ["src/**/*.test.ts"],
            exclude: [...configDefaults.exclude, ...jsdomTsTests],
          },
        },
        {
          extends: true,
          test: {
            name: "jsdom",
            environment: "jsdom",
            include: ["src/**/*.test.tsx", ...jsdomTsTests],
            setupFiles: ["./src/test-setup.ts"],
          },
        },
      ],
    },
  }),
);
