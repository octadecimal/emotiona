import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeLibrary } from "./new-library.ts";
import { TemporaryWorkspace } from "./workspace.test-support.ts";

// The real lint settings, on temporary libraries in a real Nx workspace.

// Nx and ESLint start anew here, which takes long on a busy machine.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const core = "libs/mechanaria/engine/core";
const stage = "libs/mechanaria/engine/frontend";
const reels = "libs/mechanaria/modules/reels/frontend";
const wallet = "libs/mechanaria/modules/wallet/backend";
const reelSet = "libs/mechanaria/groups/reel-set/frontend";
const operator = "libs/mechanaria/groups/operator/backend";
const game = "libs/mechanaria/games/demo";
const client = "apps/mechanaria/client";
const server = "apps/mechanaria/server";
const tools = "libs/mechanaria/tools";

interface Import {
  readonly from: string;
  readonly code: string;
  readonly file?: string;
}

const limit = (tag: string) => `A project tagged with "${tag}" can`;
const pixi = "Only the engine frontend library may import pixi.js";
const reader = "The package reader must not reach players";
const testFile = "Only a test may import a test or a test-support file";
const plainString = "Give import() a plain string";

const uses = (name: string) => `import { part } from "${name}"; part();`;

const allowed: Record<string, Import> = {
  "a side library imports the core": {
    from: stage,
    code: uses("mechanaria-engine-core/contract"),
  },
  "a module imports the core": {
    from: reels,
    code: uses("mechanaria-engine-core/contract"),
  },
  "a module imports one system's contract by its own path": {
    from: reels,
    code: uses("mechanaria-engine-core/systems/clock"),
  },
  "a backend module imports the package reader": {
    from: wallet,
    code: uses("@emotiona/consumer"),
  },
  "a group imports the core": {
    from: reelSet,
    code: uses("mechanaria-engine-core/contract"),
  },
  "a group imports a module": {
    from: reelSet,
    code: uses("mechanaria-reels-frontend"),
  },
  "a game imports the core": {
    from: game,
    code: uses("mechanaria-engine-core/contract"),
  },
  "an app imports the core": {
    from: client,
    code: uses("mechanaria-engine-core/contract"),
  },
  "an app imports its engine side library": {
    from: client,
    code: uses("mechanaria-engine-frontend/systems/stage"),
  },
  "an app imports a module": {
    from: client,
    code: uses("mechanaria-reels-frontend"),
  },
  "an app imports a group": {
    from: client,
    code: uses("mechanaria-reel-set-frontend"),
  },
  "an app imports a game": {
    from: client,
    code: uses("mechanaria-demo"),
  },
  "the server imports the package reader": {
    from: server,
    code: uses("@emotiona/consumer"),
  },
  "the engine frontend library imports pixi.js": {
    from: stage,
    code: uses("pixi.js"),
  },
  "a frontend test imports the package reader": {
    from: reels,
    file: "reader.test.ts",
    code: uses("@emotiona/consumer"),
  },
  "a test imports a test-support file": {
    from: reels,
    file: "support.test.ts",
    code: uses("./part.test-support.ts"),
  },
  "a test-support file imports another": {
    from: reels,
    file: "more.test-support.ts",
    code: uses("./part.test-support.ts"),
  },
};

const forbidden: Record<string, Import & { readonly why: string }> = {
  "the core imports a side library": {
    from: core,
    code: uses("mechanaria-engine-frontend/systems/stage"),
    why: "Circular dependency",
  },
  "the core imports the package reader": {
    from: core,
    code: uses("@emotiona/consumer"),
    why: limit("type:core"),
  },
  "a side library imports a module": {
    from: stage,
    code: uses("mechanaria-reels-frontend"),
    why: limit("type:systems"),
  },
  "a module imports another module": {
    from: reels,
    code: uses("mechanaria-symbols-frontend"),
    why: limit("type:module"),
  },
  "a module imports a group": {
    from: wallet,
    code: uses("mechanaria-operator-backend"),
    why: limit("type:module"),
  },
  "a module imports its engine side library": {
    from: reels,
    code: uses("mechanaria-engine-frontend/systems/stage"),
    why: limit("type:module"),
  },
  "a module imports a type from its engine side library": {
    from: reels,
    code: 'import type { Part } from "mechanaria-engine-frontend/systems/stage"; export type Mine = Part;',
    why: limit("type:module"),
  },
  "a module loads its engine side library later": {
    from: reels,
    code: 'export const later = () => import("mechanaria-engine-frontend/systems/stage");',
    why: limit("type:module"),
  },
  "a module passes on its engine side library": {
    from: reels,
    code: 'export * from "mechanaria-engine-frontend/systems/stage";',
    why: limit("type:module"),
  },
  "a module reaches into another library by path": {
    from: reels,
    code: 'import { part } from "../../../symbols/frontend/src/index.ts"; part();',
    why: "cannot be imported by a relative or absolute path",
  },
  "a group imports an engine side library": {
    from: reelSet,
    code: uses("mechanaria-engine-frontend/systems/stage"),
    why: limit("type:group"),
  },
  "a group imports another group": {
    from: reelSet,
    code: uses("mechanaria-hud-frontend"),
    why: limit("type:group"),
  },
  "a game imports a module": {
    from: game,
    code: uses("mechanaria-reels-frontend"),
    why: limit("type:game"),
  },
  "a library imports an app": {
    from: reelSet,
    code: uses("mechanaria-client"),
    why: limit("type:group"),
  },
  "an app imports the tools": {
    from: client,
    code: uses("mechanaria-tools/vitest"),
    why: limit("type:app"),
  },
  "the tools import a library": {
    from: tools,
    code: uses("mechanaria-engine-core/contract"),
    // Every library uses the tools, so Nx names the circle first.
    why: "Circular dependency",
  },
  "a frontend app imports a backend module": {
    from: client,
    code: uses("mechanaria-wallet-backend"),
    why: limit("side:frontend"),
  },
  "a frontend group imports a backend module": {
    from: reelSet,
    code: uses("mechanaria-wallet-backend"),
    why: limit("side:frontend"),
  },
  "a backend group imports a frontend module": {
    from: operator,
    code: uses("mechanaria-reels-frontend"),
    why: limit("side:backend"),
  },
  "the server imports the engine frontend library": {
    from: server,
    code: uses("mechanaria-engine-frontend/systems/stage"),
    why: limit("side:backend"),
  },
  "a library imports another product": {
    from: wallet,
    code: uses("emotiona-studio"),
    why: limit("product:mechanaria"),
  },
  "a module imports pixi.js": {
    from: reels,
    code: uses("pixi.js"),
    why: pixi,
  },
  "a frontend test imports pixi.js": {
    from: reels,
    file: "pixi.test.ts",
    code: uses("pixi.js"),
    why: pixi,
  },
  "the core loads part of pixi.js later": {
    from: core,
    code: 'export const later = () => import("pixi.js/app");',
    why: pixi,
  },
  "a frontend module imports the package reader": {
    from: reels,
    code: uses("@emotiona/consumer"),
    why: reader,
  },
  "the client names a type of the package reader": {
    from: client,
    code: 'export type Archive = import("@emotiona/consumer").Archive;',
    why: reader,
  },
  "a frontend test-support file imports the package reader": {
    from: reels,
    file: "reader.test-support.ts",
    code: uses("@emotiona/consumer"),
    why: reader,
  },
  "a shipped file imports a test": {
    from: reels,
    code: uses("./part.test.ts"),
    why: testFile,
  },
  "a shipped file passes on a test-support file": {
    from: wallet,
    code: 'export * from "./part.test-support.ts";',
    why: testFile,
  },
  "a shipped file loads a test-support file by its JavaScript name": {
    from: core,
    code: 'export const later = () => import("./part.test-support.js");',
    why: testFile,
  },
  "a module loads pixi.js by a template string": {
    from: reels,
    code: "export const later = () => import(`pixi.js`);",
    why: plainString,
  },
  "a module loads what a variable names": {
    from: wallet,
    code: "export const later = (name: string) => import(name);",
    why: plainString,
  },
  "a test loads another module by a template string": {
    from: reels,
    file: "later.test.ts",
    code: "export const later = () => import(`mechanaria-symbols-frontend`);",
    why: plainString,
  },
  "a module requires pixi.js": {
    from: reels,
    code: 'export const part: unknown = require("pixi.js");',
    why: "`require()` style import is forbidden",
  },
  ...Object.fromEntries(
    ["mts", "cts", "tsx", "js", "mjs", "cjs", "jsx"].flatMap((file) => [
      [
        `a module imports pixi.js in a .${file} file`,
        { from: reels, file, code: uses("pixi.js"), why: pixi },
      ],
      [
        `a module imports another module in a .${file} file`,
        {
          from: reels,
          file,
          code: uses("mechanaria-symbols-frontend"),
          why: limit("type:module"),
        },
      ],
    ]),
  ),
};

const boundaryRules = [
  "@nx/enforce-module-boundaries",
  "no-restricted-syntax",
  "@typescript-eslint/no-require-imports",
];

const workspace = new TemporaryWorkspace();
let reported: Record<string, string[]> = {};

beforeAll(async () => {
  const make = async (...what: [string, ...string[]]) => {
    const { name, folder } = await writeLibrary(workspace.root, ...what);
    workspace.link(name, join(workspace.root, folder));
  };
  const project = (folder: string, name: string, tags: readonly string[]) => {
    workspace.write(`${folder}/project.json`, JSON.stringify({ name, tags }));
    workspace.write(
      `${folder}/package.json`,
      JSON.stringify({ name, exports: { ".": "./src/index.ts" } }),
    );
  };
  await make("core");
  for (const name of ["frontend", "backend"]) await make("systems", name);
  await make("module", "reels", "frontend");
  await make("module", "symbols", "frontend");
  await make("module", "wallet", "backend");
  await make("group", "reel-set", "frontend");
  await make("group", "hud", "frontend");
  await make("group", "operator", "backend");
  await make("game", "demo");
  await make("app", "client");
  await make("app", "server");
  project("libs/shared/emotiona-consumer", "@emotiona/consumer", [
    "product:shared",
  ]);
  project("apps/emotiona/studio", "emotiona-studio", ["product:emotiona"]);

  const cases = Object.entries({ ...allowed, ...forbidden });
  for (const [index, [, { from, file, code }]] of cases.entries()) {
    workspace.write(`${from}/src/case-${index}.${file ?? "ts"}`, code);
  }
  workspace.projects();
  workspace.write(
    "lint.mjs",
    `import { ESLint } from "eslint";
const found = {};
for (const folder of ${JSON.stringify([...new Set(cases.map(([, { from }]) => from))])}) {
  const eslint = new ESLint({ cwd: ${JSON.stringify(workspace.root)} + "/" + folder });
  for (const { filePath, messages } of await eslint.lintFiles("src/case-*")) {
    const index = /case-(\\d+)/.exec(filePath)[1];
    found[index] = messages.filter(({ ruleId }) => ruleId === null || ${JSON.stringify(boundaryRules)}.includes(ruleId)).map(({ message }) => message);
  }
}
console.log("found" + JSON.stringify(found));
`,
  );
  const output = workspace.run("lint.mjs", []);
  const found = JSON.parse(
    output.slice(output.lastIndexOf("found{") + 5),
  ) as Record<string, string[]>;
  reported = Object.fromEntries(
    cases.map(([name], index) => [name, found[index] ?? ["was not linted"]]),
  );
});

afterAll(() => workspace.remove());

describe("the boundary lint rule allows", () => {
  it.each(Object.keys(allowed))("%s", (name) => {
    expect(reported[name]).toEqual([]);
  });
});

describe("the boundary lint rule refuses", () => {
  it.each(Object.entries(forbidden))("%s", (name, { why }) => {
    expect(reported[name]).toEqual([expect.stringContaining(why)]);
  });
});

it("fails instead of passing everything when Nx has not read the workspace", () => {
  rmSync(join(workspace.root, ".nx"), { recursive: true });
  expect(() => workspace.run("lint.mjs", [])).toThrow("ProjectGraph");
});
