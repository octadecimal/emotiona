import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  allowsImport,
  isFolder,
  isolatedModules,
  moduleLayers,
  testSupportFiles,
} from "../module-layers.mjs";

const src = new URL("./", import.meta.url);
const srcPath = fileURLToPath(src);
const studioPath = fileURLToPath(new URL("../", src));
const isTest = (file: string) => /\.test\.tsx?$/u.test(file);
const isExempt = (file: string) =>
  isTest(file) || testSupportFiles.includes(file);

function ownerOf(file: string): string {
  return file.split("/")[0] ?? file;
}

function importOwner(file: string, specifier: string): string | undefined {
  const path = specifier.split(/[?#]/u)[0] ?? specifier;
  const resolved = path.startsWith("/src/")
    ? resolve(studioPath, path.slice(1))
    : path.startsWith(".")
      ? resolve(srcPath, dirname(file), path)
      : undefined;
  if (resolved === undefined) return undefined;
  const withinSrc = relative(srcPath, resolved);
  if (
    isAbsolute(withinSrc) ||
    withinSrc === ".." ||
    withinSrc.startsWith(`..${sep}`)
  ) {
    return undefined;
  }
  const name = ownerOf(withinSrc.split(sep).join("/"));
  return (
    [name, `${name}.ts`, `${name}.tsx`].find((entry) =>
      moduleLayers.has(entry),
    ) ?? name
  );
}

function importSpecifiers(file: string, contents: string): string[] {
  if (!file.endsWith(".css")) {
    return ts
      .preProcessFile(contents, true, true)
      .importedFiles.map(({ fileName }) => fileName);
  }

  // Skip comments and accept quoted @imports and both forms of url().
  const imports =
    /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)|"([^"]*)"|'([^']*)')/giu;
  return [...contents.matchAll(imports)].flatMap(
    ([, doubleUrl, singleUrl, bareUrl, doubleQuoted, singleQuoted]) => {
      const specifier =
        doubleUrl ?? singleUrl ?? bareUrl ?? doubleQuoted ?? singleQuoted;
      return specifier === undefined ? [] : [specifier];
    },
  );
}

function violations(file: string, contents: string): string[] {
  const owner = ownerOf(file);
  const policy = isolatedModules.get(owner);
  if (!policy && isExempt(file)) return [];
  if (!moduleLayers.has(owner)) return [`Unassigned source: ${file}`];

  return importSpecifiers(file, contents).flatMap((fileName) => {
    const target = importOwner(file, fileName);
    const blockedPackage = policy?.blockedPackages.some(
      (pkg) => fileName === pkg || fileName.startsWith(`${pkg}/`),
    );
    return blockedPackage || (target && !allowsImport(owner, target))
      ? [`${file} cannot import ${fileName}`]
      : [];
  });
}

describe("Studio folder layers", () => {
  it("assigns every source and keeps top-level names out of nested folder names", () => {
    const entries = readdirSync(src, { withFileTypes: true });
    const actual = entries
      .filter(({ name }) => !isExempt(name))
      .map(({ name }) => name);
    expect(actual.sort()).toEqual([...moduleLayers.keys()].sort());
    for (const entry of entries.filter(({ name }) => !isExempt(name))) {
      expect(entry.isDirectory(), entry.name).toBe(isFolder(entry.name));
    }
    const nested = readdirSync(src, { recursive: true, withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.parentPath !== entries[0]?.parentPath &&
          moduleLayers.has(entry.name),
      )
      .map((entry) => `${entry.parentPath}/${entry.name}`);
    expect(nested).toEqual([]);
  });

  it("allows only imports down the layer graph", () => {
    const problems = readdirSync(src, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /\.(?:[cm]?[jt]sx?|css)$/u.test(file))
      .flatMap((file) =>
        violations(file, readFileSync(new URL(file, src), "utf8")),
      );
    expect(problems).toEqual([]);
  });

  it.each([
    ["upward import", "model/example.ts", 'import "../studio/shell";'],
    [
      "relative import that re-enters src",
      "model/example.ts",
      'import "../../src/studio/shell";',
    ],
    [
      "CSS import with a quoted url",
      "model/example.css",
      '@import url("../studio/shell.css");',
    ],
    [
      "CSS import with an unquoted url",
      "model/example.css",
      "@import url(../studio/shell.css);",
    ],
    [
      "CSS import with a quoted path",
      "model/example.css",
      '@import "../studio/shell.css";',
    ],
    ["sibling import", "analysis/example.ts", 'import "../export/view";'],
    [
      "type-only import",
      "model/example.ts",
      'import type { Runs } from "../runs/client";',
    ],
    [
      "import type expression",
      "model/example.ts",
      'type Runs = import("../runs/client").Runs;',
    ],
    [
      "dynamic import",
      "model/example.ts",
      'void import("../studio/on-demand");',
    ],
    ["upward root import", "brand.tsx", 'import "./studio/shell";'],
    ["unassigned folder", "new-folder/example.ts", ""],
  ])("rejects %s", (_kind, file, contents) => {
    expect(violations(file, contents)).toHaveLength(1);
  });

  it("ignores imports outside src and external CSS imports", () => {
    expect(
      violations("model/example.ts", 'import "../../module-layers.mjs";'),
    ).toEqual([]);
    expect(
      violations(
        "model/example.css",
        `/* @import url("../studio/ignored.css"); */
        @import url("https://example.com/theme.css");
        @import url(//example.com/theme.css);
        @import "tailwindcss";`,
      ),
    ).toEqual([]);
  });

  it("allows nested files to import their own folder and lower layers", () => {
    expect(
      violations(
        "optimize/fit-view/example.ts",
        'import "../fit-view"; void import("../../fit/fit-session");',
      ),
    ).toEqual([]);
  });
});
