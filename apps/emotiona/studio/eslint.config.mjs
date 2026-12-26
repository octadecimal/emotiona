import eslint from "@eslint/js";
import { productBoundaries } from "@slotbench/lint/product-boundaries";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import {
  allowsImport,
  escapeRegex,
  isFolder,
  isolatedModules,
  moduleLayers,
  testFileGlob,
  testSupportFiles,
  verifierPrivateFolders,
  verifierPrivateRoots,
} from "./module-layers.mjs";

const legacyFolderGlobs = (folders) =>
  folders.flatMap((folder) => [
    `./${folder}`,
    `./${folder}/*`,
    `./${folder}/**`,
    `../${folder}`,
    `../${folder}/*`,
    `../${folder}/**`,
    `**/${folder}/**`,
  ]);

function importRules(owner) {
  const folder = isFolder(owner);
  const policy = isolatedModules.get(owner);
  const blocked = [...moduleLayers.keys()].filter(
    (target) => !allowsImport(owner, target),
  );
  const targets = blocked.map((target) =>
    target.endsWith(".tsx")
      ? `${escapeRegex(target.slice(0, -4))}(?:\\.tsx?)?`
      : escapeRegex(target),
  );
  const relativePrefix = folder ? "(?:\\.\\./)+" : "\\./";
  const patterns = [
    {
      regex: `^(?:${relativePrefix}|/src/)(?:${targets.join("|")})(?:[/?#]|$)`,
      caseSensitive: true,
      message:
        policy?.message ??
        "Studio folders may import only from their own folder and lower layers. See module-layers.mjs.",
    },
  ];

  if (policy) {
    // Keep the public bundle guards, including their path globs and package subpaths.
    const group = policy.blockedPackages.length
      ? [
          ...legacyFolderGlobs(verifierPrivateFolders),
          // The Rust export crate's fixtures, not Studio's export folder.
          "!**/libs/emotiona/export/**",
          ...verifierPrivateRoots.flatMap((root) =>
            ["./", "../"].flatMap((prefix) =>
              ["", ".ts", ".tsx"].map(
                (extension) => prefix + root.slice(0, -4) + extension,
              ),
            ),
          ),
          ...policy.blockedPackages.flatMap((pkg) => [pkg, `${pkg}/*`]),
          ...(owner === "grid-motion"
            ? [
                "./verifier*",
                "./verifier/**",
                "../verifier*",
                "../verifier/**",
                "**/verifier/**",
              ]
            : []),
        ]
      : owner === "showcase"
        ? legacyFolderGlobs(blocked.filter(isFolder))
        : [];
    if (group.length) patterns.push({ group, message: policy.message });
  }

  return {
    files: [folder ? `src/${owner}/**/*.{ts,tsx}` : `src/${owner}`],
    ...(policy
      ? {}
      : {
          ignores: [
            `src/${testFileGlob}`,
            ...testSupportFiles.map((f) => `src/${f}`),
          ],
        }),
    rules: { "no-restricted-imports": ["error", { patterns }] },
  };
}

export default defineConfig([
  { ignores: ["dist/**", "playwright-report/**", "test-results/**"] },
  productBoundaries("emotiona"),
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
  ...[...moduleLayers.keys()]
    .filter((name) => isFolder(name) || name.endsWith(".tsx"))
    .map(importRules),
  {
    files: ["src/grid-motion/**/*.{ts,tsx}"],
    rules: {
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
