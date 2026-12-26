import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { layoutProblems, type GraphProject } from "./layout.ts";
import type { Library } from "./libraries.ts";
import { writeLibrary } from "./new-library.ts";
import { TemporaryWorkspace } from "./workspace.test-support.ts";

// The command's libraries, checked with the real commands and the real Nx graph.

// Nx, ESLint and the rest start anew for each check and library, which takes long on a
// busy machine.
vi.setConfig({ testTimeout: 600_000, hookTimeout: 180_000 });

const core = fileURLToPath(new URL("../../engine/core", import.meta.url));

let workspace: TemporaryWorkspace;
let projects: GraphProject[];
const made: Library[] = [];

beforeAll(async () => {
  workspace = new TemporaryWorkspace();
  workspace.copy(core, "libs/mechanaria/engine/core", "mechanaria-engine-core");
  workspace.link("zod", join(core, "node_modules/zod"));
  for (const [type, ...names] of [
    ["module", "round-picker", "backend"],
    ["module", "reels", "frontend"],
    ["group", "reel-set", "frontend"],
    ["game", "demo"],
    ["systems", "frontend"],
    ["app", "server"],
    ["editing"],
    ["preview"],
    ["parts"],
    ["view", "rail"],
    ["studio"],
  ] as const) {
    made.push(await writeLibrary(workspace.root, type, ...names));
  }
  workspace.write(
    "libs/mechanaria/modules/reels/frontend/src/clock.test.ts",
    `import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { expect, it } from "vitest";

it("uses a system by the system's own path", () => {
  const clock = createStandInClock();
  clock.advance(5);
  expect(clock.system.now()).toBe(5);
});
`,
  );
  // The layout check must leave another product's projects alone.
  workspace.write(
    "apps/emotiona/studio/project.json",
    '{ "name": "emotiona-studio", "tags": ["product:emotiona"], "targets": { "test": {} } }',
  );
  projects = workspace.projects();
});

afterAll(() => workspace.remove());

describe("the command", () => {
  it("names each library after its folder", () => {
    expect(made.map(({ name }) => name)).toEqual([
      "mechanaria-round-picker-backend",
      "mechanaria-reels-frontend",
      "mechanaria-reel-set-frontend",
      "mechanaria-demo",
      "mechanaria-engine-frontend",
      "mechanaria-server",
      "mechanaria-studio-editing",
      "mechanaria-studio-preview",
      "mechanaria-studio-parts",
      "mechanaria-studio-rail",
      "mechanaria-studio",
    ]);
  });

  it("makes libraries that follow the layout", () => {
    expect(layoutProblems(workspace.root, projects)).toEqual([]);
  });

  it.each([
    ["formatting", "prettier/bin/prettier.cjs", ["--check", "."]],
    ["lint", "eslint/bin/eslint.js", ["."]],
    ["types", "typescript/bin/tsc", []],
    ["shipped types", "typescript/bin/tsc", ["-p", "tsconfig.src.json"]],
    ["tests", "vitest/vitest.mjs", ["run"]],
  ])("makes libraries that pass %s", (_, script, args) => {
    for (const { folder } of made) {
      const path = join(workspace.root, "node_modules", script);
      expect(() => workspace.run(path, args, folder)).not.toThrow();
    }
  });

  it("makes libraries that a change to the tools checks again", () => {
    const nx = join(workspace.root, "node_modules/nx/dist/bin/nx.js");
    const affected = (file: string) =>
      (
        JSON.parse(
          workspace.run(nx, [
            "show",
            "projects",
            "--json",
            "--affected",
            `--files=${file}`,
          ]),
        ) as string[]
      ).sort();
    const everyLibrary = [
      "mechanaria-tools",
      "mechanaria-engine-core",
      ...made.map(({ name }) => name),
    ].sort();
    expect(affected("libs/mechanaria/tools/src/eslint.ts")).toEqual(
      everyLibrary,
    );
    // Every product's settings start from this file, and each library names it itself.
    for (const { folder } of made) {
      expect(
        readFileSync(join(workspace.root, folder, "project.json"), "utf8"),
      ).toContain('"{workspaceRoot}/tsconfig.base.json"');
    }
    expect(affected("tsconfig.base.json")).toEqual(
      expect.arrayContaining(everyLibrary),
    );
    expect(affected("apps/emotiona/studio/main.ts")).toEqual([
      "emotiona-studio",
    ]);
  });

  it("refuses a name that has no place, and a library that exists", async () => {
    const { root } = workspace;
    await expect(
      writeLibrary(root, "module", "Reels", "frontend"),
    ).rejects.toThrow("lower case");
    await expect(writeLibrary(root, "module", "wild")).rejects.toThrow(
      "Use one of these",
    );
    await expect(writeLibrary(root, "game", "demo")).rejects.toThrow(
      "already holds a library",
    );
  });
});

describe("the command refuses a name", () => {
  it.each([
    ["of the engine", "module", "engine", "frontend"],
    ["of the engine, for a group", "group", "engine", "backend"],
    ["of the engine, for a game", "game", "engine-core"],
    ["of the tools", "game", "tools"],
    ["of an app", "game", "client"],
    ["of a studio library", "view", "parts"],
    ["of the studio app, for a game", "game", "studio"],
    ["that a view could have", "game", "studio-rail"],
    ["that a module could have, for a view", "view", "rail-frontend"],
    ["that a module could have", "game", "symbols-frontend"],
  ])("%s", async (_, type, ...names) => {
    await expect(writeLibrary(workspace.root, type, ...names)).rejects.toThrow(
      "Use one of these",
    );
  });

  it("that a module already has, for a group, and the other way round", async () => {
    const taken = "already has the name";
    const { root } = workspace;
    await expect(
      writeLibrary(root, "group", "reels", "frontend"),
    ).rejects.toThrow(taken);
    await expect(
      writeLibrary(root, "module", "reel-set", "frontend"),
    ).rejects.toThrow(taken);
  });

  it.each(["3d", "class", "await", "descriptor", "define-module"])(
    "that code cannot use, such as %s",
    async (name) => {
      await expect(
        writeLibrary(workspace.root, "module", name, "frontend"),
      ).rejects.toThrow("cannot name");
    },
  );
});

describe("the layout check fails", () => {
  const folder = "libs/mechanaria/modules/reels/frontend";

  /** The problems after one file changes. Without a text, the file is deleted. */
  function after(file: string, change: (text: string) => string | undefined) {
    const path = `${folder}/${file}`;
    const isThere = existsSync(join(workspace.root, path));
    const before = isThere ? workspace.read(path) : "";
    const text = change(before);
    if (text === undefined) rmSync(join(workspace.root, path));
    else workspace.write(path, text);
    try {
      return layoutProblems(workspace.root, workspace.projects());
    } finally {
      if (isThere) workspace.write(path, before);
      else rmSync(join(workspace.root, path));
    }
  }

  it.each([
    [
      "a missing tag",
      "project.json",
      (text: string) => text.replace('"type:module",', ""),
      "the tag list",
    ],
    [
      "a missing product tag",
      "project.json",
      (text: string) => text.replace('"product:mechanaria",', ""),
      "the tag list",
    ],
    [
      "a wrong tag",
      "project.json",
      (text: string) => text.replace("side:frontend", "side:backend"),
      "the tag list",
    ],
    [
      "a wrong project name",
      "project.json",
      (text: string) => text.replace("mechanaria-reels-frontend", "reels"),
      "the Nx project name",
    ],
    [
      "a wrong package name",
      "package.json",
      (text: string) => text.replace("mechanaria-reels-frontend", "reels"),
      "the package name",
    ],
    [
      "a version that differs from its descriptor's",
      "src/descriptor.json",
      (text: string) => text.replace("0.1.0", "0.2.0"),
      "the version in src/descriptor.json",
    ],
    [
      "an empty version",
      "package.json",
      (text: string) => text.replace('"0.1.0"', '""'),
      "package.json has no version",
    ],
    [
      "a name that differs from its descriptor's",
      "src/descriptor.json",
      (text: string) => text.replace("mechanaria-reels-frontend", "reels"),
      "the name in src/descriptor.json",
    ],
    [
      "a missing descriptor",
      "src/descriptor.json",
      () => undefined,
      "src/descriptor.json is missing",
    ],
    [
      "TypeScript settings of its own",
      "tsconfig.json",
      (text: string) => text.replace('"types"', '"strict": false, "types"'),
      "tsconfig.json is",
    ],
    [
      "lint settings of its own",
      "eslint.config.mjs",
      () => "export default [];\n",
      "eslint.config.mjs does not hold the shared settings",
    ],
    [
      "a settings file that wins over the shared one",
      "eslint.config.js",
      () => "export default [];\n",
      "eslint.config.js replaces the shared settings",
    ],
    [
      "a list of files that the formatter skips",
      ".prettierignore",
      () => "src\n",
      ".prettierignore replaces the shared settings",
    ],
    [
      "a command of its own",
      "project.json",
      (text: string) => text.replace("eslint .", "eslint src"),
      "the lint target",
    ],
    [
      "another version of a shared package",
      "package.json",
      (text: string) => text.replace(/"vitest": "[^"]+"/, '"vitest": "4.0.0"'),
      "the development package vitest",
    ],
  ])("a library with %s", (_, file, change, problem) => {
    const problems = after(file, change);
    expect(problems).not.toEqual([]);
    expect(problems[0]).toContain(`${folder}: ${problem}`);
  });

  it("a library with settings files below its top folder", () => {
    const files = [
      ".editorconfig",
      ".prettierignore",
      ".prettierrc",
      "eslint.config.mjs",
      "package.json",
      "tsconfig.json",
      "vitest.config.mjs",
    ].map((file) => `src/parts/dist/${file}`);
    for (const file of files) workspace.write(`${folder}/${file}`, "{}\n");
    try {
      expect(layoutProblems(workspace.root, projects).sort()).toEqual(
        files.map((file) => `${folder}: ${file} replaces the shared settings`),
      );
    } finally {
      rmSync(join(workspace.root, folder, "src/parts"), { recursive: true });
    }
  });

  it("TypeScript settings of its own for an app's browser tests", () => {
    const app = "apps/mechanaria/server";
    const settings = `${app}/e2e/tsconfig.json`;
    const shared = JSON.parse(
      workspace.read(`${app}/tsconfig.json`).replaceAll('"../', '"../../'),
    ) as object;
    const problemsWith = (content: object) => {
      workspace.write(settings, JSON.stringify(content));
      return layoutProblems(workspace.root, projects);
    };
    try {
      expect(problemsWith({ ...shared, include: ["."] })).toEqual([]);
      expect(problemsWith({ include: ["."] })[0]).toContain(
        `${app}: e2e/tsconfig.json is`,
      );
      rmSync(join(workspace.root, settings));
      workspace.write(`${app}/e2e/page.test.ts`, "");
      expect(layoutProblems(workspace.root, projects)[0]).toContain(
        `${app}: e2e/tsconfig.json is missing`,
      );
    } finally {
      rmSync(join(workspace.root, app, "e2e"), { recursive: true });
    }
  });

  it.each([
    ["without a version", ""],
    ["with a version that is not text", '"version": ["0.1.0"],'],
  ])("a library %s, even when its descriptor is the same", (_, version) => {
    const descriptor = `${folder}/src/descriptor.json`;
    const before = workspace.read(descriptor);
    const without = (text: string) =>
      text.replace(/"version": "[^"]+",/, version);
    workspace.write(descriptor, without(before));
    try {
      expect(after("package.json", without)).toEqual([
        `${folder}: package.json has no version such as 0.1.0`,
      ]);
    } finally {
      workspace.write(descriptor, before);
    }
  });

  it.each([
    "libs/mechanaria/stray",
    // This would take the package name of the library that may import pixi.js.
    "libs/mechanaria/modules/engine/frontend",
    "libs/mechanaria/games/engine-frontend",
  ])("a project in %s, where no library belongs", (root) => {
    const project = { name: "it", root, tags: ["product:mechanaria"] };
    expect(layoutProblems(workspace.root, [project])).toEqual([
      `${root}: no Mechanaria library belongs in this folder`,
    ]);
  });
});
