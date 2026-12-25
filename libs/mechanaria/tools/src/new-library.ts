// Makes a Mechanaria library from its type, name and side:
//
//   node libs/mechanaria/tools/src/new-library.ts module reels frontend
//   node libs/mechanaria/tools/src/new-library.ts group reel-set frontend
//   node libs/mechanaria/tools/src/new-library.ts game pocket-lines
//   node libs/mechanaria/tools/src/new-library.ts systems frontend
//   node libs/mechanaria/tools/src/new-library.ts app client
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { format } from "prettier";
import { libraryAt, type Library } from "./libraries.ts";
import { libraryFiles } from "./library-files.ts";

const parents: Readonly<Record<string, string>> = {
  module: "libs/mechanaria/modules",
  group: "libs/mechanaria/groups",
  game: "libs/mechanaria/games",
  core: "libs/mechanaria/engine/core",
  systems: "libs/mechanaria/engine",
  app: "apps/mechanaria",
};

export async function writeLibrary(
  root: string,
  type: string,
  ...names: readonly string[]
): Promise<Library> {
  const folder = [parents[type], ...names].join("/");
  const library = libraryAt(folder);
  if (library?.type !== type) {
    throw new Error(
      `Use one of these. Names are lower case, with hyphens:
  module <name> <frontend or backend>
  group <name> <frontend or backend>
  game <name>
  systems <frontend or backend>
  app <client or server>`,
    );
  }
  if (existsSync(join(root, folder, "project.json"))) {
    throw new Error(`${folder} already holds a library.`);
  }
  for (const [path, content] of Object.entries(libraryFiles(library))) {
    const file = join(root, folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, await format(content, { filepath: file }), {
      flag: "wx",
    });
  }
  return library;
}

if (import.meta.main) {
  try {
    const library = await writeLibrary(
      process.cwd(),
      process.argv[2] ?? "",
      ...process.argv.slice(3),
    );
    console.log(
      `Made ${library.name}. Run "corepack pnpm install", then check it with "corepack pnpm exec nx run-many --projects=${library.name},mechanaria-tools --targets=format,lint,typecheck,test".`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
