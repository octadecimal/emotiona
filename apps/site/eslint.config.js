import { productBoundaries } from "@slotbench/lint/product-boundaries";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist/", ".cloudflare/", ".preview/", ".browser-state/", "docs/", "test-results/"]),
  productBoundaries("site"),
  tseslint.configs.recommended,
  // The TypeScript and this file get type information and the type-aware rules.
  // site/main.js is published as it is and keeps the rules above.
  {
    files: ["**/*.ts", "eslint.config.js"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // Not the project service, which would miss the files that only tsconfig.node.json covers.
        project: ["./tsconfig.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: { "@typescript-eslint/no-unsafe-type-assertion": "error" },
  },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
);
