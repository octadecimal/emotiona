import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const STUDIO_PRIVATE_DIRS = [
  "accounts",
  "analysis",
  "auth",
  "editor",
  "export",
  "fit",
  "games",
  "generation",
  "library",
  "model",
  "optimize",
  "playtest",
  "preferences",
  "release-history",
  "round-contract",
  "round-player",
  "runs",
  "showcase",
  "stage-kit",
  "studio",
  "targets",
  "tour",
];

const STUDIO_PRIVATE_ROOT_MODULES = ["main", "sign-in-main"];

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
                "../studio",
                "../studio/*",
                "../studio/**",
                "../tour",
                "../tour/*",
                "../tour/**",
                "../model",
                "../model/*",
                "../model/**",
                "../runs",
                "../runs/*",
                "../runs/**",
                "../stage-kit",
                "../stage-kit/*",
                "../stage-kit/**",
                "../fit",
                "../fit/*",
                "../fit/**",
                "../optimize",
                "../optimize/*",
                "../optimize/**",
                "../editor",
                "../editor/*",
                "../editor/**",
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
                "**/studio/**",
                "**/tour/**",
                "**/model/**",
                "**/runs/**",
                "**/stage-kit/**",
                "**/fit/**",
                "**/optimize/**",
                "**/editor/**",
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
