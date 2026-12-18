import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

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
]);
