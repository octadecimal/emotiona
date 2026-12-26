/* What the rule tests read. They walk the folders, so a new part is covered
   without an edit. */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import postcss, { type Root } from "postcss";

export const source = import.meta.dirname;

function files(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((path) => path.split(sep).join("/"))
    .sort();
}

/** The style sheets under src, as paths from src. */
export function styleSheets(): string[] {
  return files(source).filter((path) => path.endsWith(".css"));
}

/** The TypeScript under src and .storybook, without the tests. */
export function scripts(): string[] {
  const storybook = resolve(source, "../.storybook");
  return [
    ...files(source),
    ...files(storybook).map((path) => `../.storybook/${path}`),
  ].filter(
    (path) =>
      /\.tsx?$/u.test(path) && !/\.test\.tsx?$|(^|\/)rules\.ts$/u.test(path),
  );
}

export function text(path: string): string {
  return readFileSync(join(source, path), "utf8");
}

export function read(path: string): Root {
  return postcss.parse(text(path), { from: path });
}
