import { relative } from "node:path";
import js from "@eslint/js";
import { readCachedProjectGraph, workspaceRoot } from "@nx/devkit";
import nx from "@nx/eslint-plugin";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import { libraryAt, mayImport } from "./libraries.ts";

const sideLimits = (["frontend", "backend"] as const).map((side) => ({
  sourceTag: `side:${side}`,
  onlyDependOnLibsWithTags: [`side:${side}`, "side:shared", "product:shared"],
}));

const typeLimits = Object.entries(mayImport).map(([type, tags]) => ({
  sourceTag: `type:${type}`,
  onlyDependOnLibsWithTags: [...tags],
}));

const productLimit = {
  sourceTag: "product:mechanaria",
  onlyDependOnLibsWithTags: ["product:mechanaria", "product:shared"],
};

/** Bans a package however it is imported. */
function ban(name: string, message: string) {
  const source = `/^${name.replaceAll(/[./]/g, "\\$&")}(\\/|$)/`;
  return {
    selector: `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType)[source.value=${source}]`,
    message,
  };
}

const pixi = ban(
  "pixi.js",
  "Only the engine frontend library may import pixi.js.",
);
const reader = ban(
  "@emotiona/consumer",
  "The package reader must not reach players. Only a frontend test may import it.",
);

/** The lint settings of the library in this folder. Pass `import.meta.dirname`. */
export function libraryLint(folder: string) {
  const path = relative(workspaceRoot, folder).replaceAll("\\", "/");
  const library = libraryAt(path);
  if (!library) throw new Error(`No Mechanaria library belongs in ${path}`);

  // Without a project graph Nx's rule passes everything, so fail instead. Nx always
  // has one when it runs a target.
  readCachedProjectGraph();

  const always = library.name === "mechanaria-engine-frontend" ? [] : [pixi];
  const shipped = library.side === "frontend" ? [...always, reader] : always;

  return defineConfig([
    { ignores: ["dist/**"] },
    nx.configs["flat/base"],
    {
      files: ["**/*.ts"],
      extends: [
        js.configs.recommended,
        tseslint.configs.recommendedTypeChecked,
      ],
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir: folder },
      },
      linterOptions: { reportUnusedDisableDirectives: "error" },
      rules: {
        "@nx/enforce-module-boundaries": [
          "error",
          { depConstraints: [productLimit, ...typeLimits, ...sideLimits] },
        ],
        "no-restricted-syntax": ["error", ...shipped],
      },
    },
    {
      files: ["**/*.test.ts"],
      rules: { "no-restricted-syntax": ["error", ...always] },
    },
  ]);
}
