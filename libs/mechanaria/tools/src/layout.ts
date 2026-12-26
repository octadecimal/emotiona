import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { libraryAt, reactTypes, tagsOf, type Library } from "./libraries.ts";
import {
  browserTests,
  publishedData,
  reactNames,
  requiredPackages,
  sharedSettings,
} from "./library-files.ts";

/** What the layout check needs from a project in Nx's graph. */
export interface GraphProject {
  readonly name: string;
  readonly root: string;
  readonly tags: readonly string[];
}

type Json = Record<string, unknown>;

// A file like this would replace the shared settings for its folder.
const settingFile =
  /^(?:\.prettier(?:rc|ignore)|prettier\.config|\.editorconfig|\.eslintrc|eslint\.config|vitest\.(?:config|workspace)|tsconfig\.json$|package\.json$)/;

// Storybook loads many kinds of file from its folder by their names, so every file
// there is a settings file. The exception is its own record of the commands it ran.
const storybookFile = /(?:^|\/)\.storybook\/(?!storybook\.lock$)/;

/** The settings files in a library's folder and the folders below it. */
function settingFiles(folder: string, below = ""): string[] {
  return readdirSync(join(folder, below), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = posix.join(below, entry.name);
      if (entry.isDirectory()) {
        return ["node_modules", "dist"].includes(path)
          ? []
          : settingFiles(folder, path);
      }
      return settingFile.test(entry.name) || storybookFile.test(path)
        ? [path]
        : [];
    },
  );
}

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
  // A link in a document names one exact version, so nothing else can be linked to.
  const { version } = manifest;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    problems.push("package.json has no version such as 0.1.0");
  }
  same(
    "the prettier setting in package.json",
    manifest["prettier"],
    "mechanaria-tools/prettier.json",
  );
  if (library.type !== "tools") {
    const required = requiredPackages(library);
    const runtime = (manifest["dependencies"] ?? {}) as Json;
    const packages = (manifest["devDependencies"] ?? {}) as Json;
    for (const [name, version] of Object.entries(required.dependencies)) {
      same(`the package ${name}`, runtime[name], version);
    }
    for (const [name, version] of Object.entries(required.devDependencies)) {
      same(`the development package ${name}`, packages[name], version);
    }
  }
  // A library without React lists it nowhere.
  if (!reactTypes.includes(library.type)) {
    const listed = [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ].flatMap((field) => Object.keys((manifest[field] ?? {}) as Json));
    for (const name of reactNames) {
      if (listed.includes(name)) {
        problems.push(`package.json lists ${name}, which it may not use`);
      }
    }
  }

  const { "project.json": shared, ...always } = sharedSettings(library);
  const files: Readonly<Record<string, string | object>> =
    ["app", "studio"].includes(library.type) &&
    existsSync(join(folder, browserTests.folder))
      ? {
          ...always,
          [`${browserTests.folder}/tsconfig.json`]:
            browserTests.settings(library),
        }
      : always;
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
  for (const path of settingFiles(folder)) {
    if (path !== "package.json" && !(path in files)) {
      problems.push(`${path} replaces the shared settings`);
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
