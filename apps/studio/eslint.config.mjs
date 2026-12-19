import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const STUDIO_PRIVATE_DIRS = [
  "accounts",
  "analysis",
  "auth",
  "buckets",
  "compare",
  "export",
  "games",
  "generation",
  "help",
  "legacy-conversion",
  "library",
  "optimize",
  "overview",
  "playback",
  "playtest",
  "preferences",
  "preview",
  "reels",
  "release-history",
  "replay",
  "round-contract",
  "round-player",
  "showcase",
  "studio-preview",
  "symbols",
  "targets",
  "tour",
  "tour-v1",
];

const STUDIO_PRIVATE_ROOT_MODULES = [
  "dialogs",
  "landscape",
  "main",
  "service-transport",
  "session",
  "sign-in-main",
  "skyline-art",
  "studio",
  "studio-navigation",
  "views",
  "workspace",
  "workspace-header",
  "workspace-run-dock",
  "workspace-run-nav.css",
];

const VERIFIER_BLOCKED_STUDIO_PATTERNS = [
  ...STUDIO_PRIVATE_DIRS.flatMap((dir) => [
    `./${dir}`,
    `./${dir}/*`,
    `./${dir}/**`,
    `../${dir}`,
    `../${dir}/*`,
    `../${dir}/**`,
    `**/${dir}/**`,
  ]),
  ...STUDIO_PRIVATE_ROOT_MODULES.flatMap((mod) => [
    `./${mod}`,
    `./${mod}.ts`,
    `./${mod}.tsx`,
    `../${mod}`,
    `../${mod}.ts`,
    `../${mod}.tsx`,
  ]),
  "@tanstack/react-router",
  "@tanstack/react-router/*",
  "@hookstate/core",
  "@hookstate/core/*",
  "react-joyride",
  "react-joyride/*",
  "ajv",
  "ajv/*",
];

const GRID_MOTION_BLOCKED_PATTERNS = [
  ...VERIFIER_BLOCKED_STUDIO_PATTERNS,
  "./verifier*",
  "./verifier/**",
  "../verifier*",
  "../verifier/**",
  "**/verifier/**",
];

export default defineConfig([
  { ignores: ["dist/**", "playwright-report/**", "test-results/**"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["src/showcase/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "../studio-preview",
                "../studio-preview/*",
                "../studio-preview/**",
                "../tour-v1",
                "../tour-v1/*",
                "../tour-v1/**",
                "../generation",
                "../generation/*",
                "../generation/**",
                "../analysis",
                "../analysis/*",
                "../analysis/**",
                "../export",
                "../export/*",
                "../export/**",
                "../games",
                "../games/*",
                "../games/**",
                "../accounts",
                "../accounts/*",
                "../accounts/**",
                "../auth",
                "../auth/*",
                "../auth/**",
                "**/studio-preview/**",
                "**/tour-v1/**",
                "**/generation/**",
                "**/analysis/**",
                "**/export/**",
                "**/games/**",
                "**/accounts/**",
                "**/auth/**",
              ],
              message:
                "src/showcase must stay isolated from Studio workspace, tour, math, export, games, accounts, and auth modules so sign-in.html never bundles private Studio code.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/verifier/**/*.{ts,tsx}", "src/verify-main.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: VERIFIER_BLOCKED_STUDIO_PATTERNS,
              message:
                "Public /verify code must stay strictly isolated from private Studio modules and Studio-only runtime packages so verify.html never leaks authenticated Studio code.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/grid-motion/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: GRID_MOTION_BLOCKED_PATTERNS,
              message:
                "src/grid-motion is shared by Studio Playtest and public /verify, so it must not import private Studio modules, /verify modules, or Studio-only runtime packages.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message:
            "src/grid-motion must not use dynamic imports so /verify bundles it statically.",
        },
      ],
    },
  },
]);
