import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { libraryAt, tagsOf, type Library } from "./libraries.ts";
import {
  publishedData,
  settingPackages,
  sharedSettings,
} from "./library-files.ts";

/** What the layout check needs from a project in Nx's graph. */
export interface GraphProject {
  readonly name: string;
  readonly root: string;
  readonly tags: readonly string[];
}

type Json = Record<string, unknown>;

// A file here would replace the shared settings for the folder.
const settingFile =
  /^(?:\.prettierrc|prettier\.config|\.editorconfig|\.eslintrc|eslint\.config|vitest\.(?:config|workspace))/;

/** Every way in which the Mechanaria projects of a workspace break the layout. */
export function layoutProblems(
  workspace: string,
  projects: readonly GraphProject[],
): string[] {
  return projects
    .filter(
      ({ root, tags }) =>
        /^(?:apps|libs)\/mechanaria\//.test(root) ||
        tags.includes("product:mechanaria"),
    )
    .flatMap((project) => {
      const library = libraryAt(project.root);
      const problems = library
        ? libraryProblems(join(workspace, project.root), library, project)
        : ["no Mechanaria library belongs in this folder"];
      return problems.map((problem) => `${project.root}: ${problem}`);
    });
}

function libraryProblems(
  folder: string,
  library: Library,
  project: GraphProject,
): string[] {
  const problems: string[] = [];
  const text = (path: string) =>
    existsSync(join(folder, path))
      ? readFileSync(join(folder, path), "utf8").replaceAll("\r\n", "\n")
      : undefined;
  const json = (path: string): Json => {
    const content = text(path);
    if (content !== undefined) return JSON.parse(content) as Json;
    problems.push(`${path} is missing`);
    return {};
  };
  const same = (what: string, actual: unknown, expected: unknown) => {
    if (!isDeepStrictEqual(actual, expected)) {
      problems.push(
        `${what} is ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`,
      );
    }
  };

  same("the Nx project name", project.name, library.name);
  same(
    "the tag list",
    // Nx adds tags of its own, such as npm:private.
    project.tags.filter((tag) => /^(?:product|type|side):/.test(tag)).sort(),
    [...tagsOf(library)].sort(),
  );

  const manifest = json("package.json");
  same("the package name", manifest["name"], library.name);
  same(
    "the prettier setting in package.json",
    manifest["prettier"],
    "mechanaria-tools/prettier.json",
  );
  if (library.type !== "tools") {
    const packages = (manifest["devDependencies"] ?? {}) as Json;
    for (const [name, version] of Object.entries(settingPackages)) {
      same(`the development package ${name}`, packages[name], version);
    }
  }

  const { "project.json": shared, ...files } = sharedSettings(library);
  const own = json("project.json");
  same(
    "the input list named library",
    (own["namedInputs"] as Json | undefined)?.["library"],
    shared.namedInputs.library,
  );
  for (const [name, target] of Object.entries(shared.targets)) {
    const actual = (own["targets"] as Record<string, Json> | undefined)?.[name];
    // A library may run something of its own first.
    const { dependsOn } = actual ?? {};
    same(
      `the ${name} target`,
      actual,
      dependsOn ? { ...target, dependsOn } : target,
    );
  }
  for (const [path, expected] of Object.entries(files)) {
    if (typeof expected !== "string") same(path, json(path), expected);
    else if (text(path) !== expected) {
      problems.push(`${path} does not hold the shared settings`);
    }
  }
  for (const file of readdirSync(folder)) {
    if (settingFile.test(file) && !(file in files)) {
      problems.push(`${file} replaces the shared settings`);
    }
  }

  const data = publishedData[library.type];
  if (data) {
    const published = json(data);
    same(`the name in ${data}`, published["name"], library.name);
    same(`the version in ${data}`, published["version"], manifest["version"]);
  }
  return problems;
}
