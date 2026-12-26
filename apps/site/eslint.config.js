import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist/", ".cloudflare/", ".preview/", ".browser-state/", "docs/", "test-results/"]),
  tseslint.configs.recommended,
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
);
