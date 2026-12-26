import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { Script } from "node:vm";
import { tagsOf, type Library } from "./libraries.ts";

const tools = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { devDependencies: Record<string, string> };

/** The packages every library's commands and settings run from, at one version. */
export const settingPackages: Readonly<Record<string, string>> = {
  ...tools.devDependencies,
  "mechanaria-tools": "workspace:*",
};

function target(command: string) {
  return {
    command,
    cache: true,
    inputs: ["library", "^library"],
    outputs: [],
    options: { cwd: "{projectRoot}" },
  };
}

/** A library's own files, and the TypeScript options of every product that it extends. */
const libraryInputs = [
  "{projectRoot}/**/*",
  "{workspaceRoot}/tsconfig.base.json",
];

/**
 * Every library depends on the tools, so what they list here re-checks every library:
 * the Node version, and the workflow that runs the checks.
 */
const toolsInputs = [
  ...libraryInputs,
  "{workspaceRoot}/.nvmrc",
  "{workspaceRoot}/.github/workflows/ci.yml",
  { runtime: "node -v" },
];

// Each library names the root file itself. A relative path in the tools package would
// break in the tools that look for it where the package is linked.
const compilerOf = ({ side }: Library, folder: string) => [
  posix.relative(folder, "tsconfig.base.json"),
  `mechanaria-tools/tsconfig/${side}.json`,
];

/**
 * The settings of an app's browser tests. They are in `e2e`, not in `src`, where the unit
 * tests would run them too.
 */
export const browserTests = {
  folder: "e2e",
  settings: (library: Library) => ({
    extends: compilerOf(library, `${library.folder}/e2e`),
    compilerOptions: { types: ["node"] },
    include: ["."],
  }),
};

/** The settings every library shares. The layout check fails one that differs. */
export function sharedSettings(library: Library) {
  const compiler = compilerOf(library, library.folder);
  return {
    "project.json": {
      $schema: posix.relative(
        library.folder,
        "node_modules/nx/schemas/project-schema.json",
      ),
      name: library.name,
      tags: tagsOf(library),
      namedInputs: {
        library: library.type === "tools" ? toolsInputs : libraryInputs,
      },
      targets: {
        format: target("prettier --check ."),
        lint: target("eslint ."),
        typecheck: target("tsc && tsc --project tsconfig.src.json"),
        test: target("vitest run"),
      },
    },
    // Tests may use Node. What ships is checked again without it.
    "tsconfig.json": {
      extends: compiler,
      compilerOptions: { types: ["node"] },
      include: ["src"],
    },
    "tsconfig.src.json": {
      extends: compiler,
      include: ["src"],
      exclude: ["src/**/*.test.ts", "src/**/*.test-support.ts"],
    },
    "eslint.config.mjs":
      'import { libraryLint } from "mechanaria-tools/eslint";\n\nexport default libraryLint(import.meta.dirname);\n',
    "vitest.config.mjs": 'export { default } from "mechanaria-tools/vitest";\n',
  } as const;
}

/** Where the data that repeats a library's name and version lives. */
export const publishedData: Partial<Record<Library["type"], string>> = {
  module: "src/descriptor.json",
  group: "src/group.json",
};

const version = "0.1.0";

function exportsOf({ type }: Library): Record<string, string> {
  switch (type) {
    // Each part has its own import path, so no slice edits a shared entry file.
    case "core":
    case "systems":
      return { "./*": "./src/*/index.ts" };
    case "game":
      return { ".": "./src/index.ts", "./*": "./*" };
    default:
      return { ".": "./src/index.ts" };
  }
}

function packageJson(library: Library) {
  const usesCore = library.type !== "core";
  return {
    name: library.name,
    version,
    private: true,
    license: "PolyForm-Noncommercial-1.0.0",
    type: "module",
    exports: exportsOf(library),
    prettier: "mechanaria-tools/prettier.json",
    ...(usesCore
      ? { dependencies: { "mechanaria-engine-core": "workspace:*" } }
      : {}),
    devDependencies: Object.fromEntries(
      Object.entries(settingPackages).sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  };
}

/** Whether a constant can have a name in the file below, beside what that imports. */
function canName(constant: string): boolean {
  const imports = "createRunning, defineModule, defineGroup, descriptor, group";
  try {
    new Script(
      `"use strict"; async (${imports}) => { const ${constant} = 0; };`,
    );
    return true;
  } catch {
    return false;
  }
}

/** A start for the library's own files, which the layout check leaves alone. */
function sources({
  type,
  name,
  side,
}: Library): Record<string, string | object> {
  const data = publishedData[type];
  if (!data) {
    return {
      "src/index.ts":
        type === "core" || type === "systems"
          ? "// TypeScript wants a file to check. Delete this one once a folder here has code.\nexport {};\n"
          : "export {};\n",
    };
  }
  const words = name.replace(/^mechanaria-/, "").replace(`-${side}`, "");
  const title = words.replaceAll("-", " ");
  const constant = words.replace(/-([a-z0-9])/g, (_, first: string) =>
    first.toUpperCase(),
  );
  if (!canName(constant)) {
    throw new Error(`"${constant}" cannot name what the library exports.`);
  }
  const facts = {
    name,
    version,
    title: title.charAt(0).toUpperCase() + title.slice(1),
    about: "Say here what it does, in one sentence.",
  };
  return {
    [data]: facts,
    "src/index.ts":
      type === "module"
        ? `import { createRunning, defineModule } from "mechanaria-engine-core/contract";
import descriptor from "./descriptor.json" with { type: "json" };

export const ${constant} = defineModule(descriptor, (_context, descriptor) =>
  createRunning(descriptor, () => ({ triggers: {} })),
);
`
        : `import { defineGroup } from "mechanaria-engine-core/contract";
import group from "./group.json" with { type: "json" };

export const ${constant} = defineGroup(group);
`,
  };
}

/** Every file of a new library, by its path in the library's folder. */
export function libraryFiles(library: Library): Record<string, string> {
  const files = {
    "package.json": packageJson(library),
    ...sharedSettings(library),
    ...sources(library),
  };
  return Object.fromEntries(
    Object.entries(files).map(([path, content]) => [
      path,
      typeof content === "string"
        ? content
        : `${JSON.stringify(content, null, 2)}\n`,
    ]),
  );
}
