// @vitest-environment node
import { describe, expect, it } from "vitest";
import { styleSheets, read } from "../rules.ts";
import { colorNames } from "./color-names.ts";

const themes = styleSheets().filter((path) => path.startsWith("themes/"));

it("finds a theme", () => {
  expect(themes).toContain("themes/emotiona.css");
});

describe.each(themes)("%s", (path) => {
  const name = path.slice("themes/".length, -".css".length);
  const root = read(path);

  it("is one block under its data-theme attribute", () => {
    const rules = root.nodes.filter((node) => node.type !== "comment");
    expect(rules.map((node) => node.type === "rule" && node.selector)).toEqual([
      `[data-theme="${name}"]`,
    ]);
  });

  it("defines exactly the listed color names", () => {
    const defined: string[] = [];
    root.walkDecls((declaration) => {
      defined.push(declaration.prop);
    });
    expect(defined.sort()).toEqual([...colorNames].sort());
  });
});

it("is asked only for listed colors", () => {
  const listed = new Set<string>(colorNames);
  const unknown = styleSheets().flatMap((path) => {
    const found: string[] = [];
    read(path).walkDecls((declaration) => {
      for (const [, color] of declaration.value.matchAll(
        /var\(\s*(--color-[\w-]+)/gu,
      )) {
        if (color !== undefined && !listed.has(color)) {
          found.push(`${path}: ${color}`);
        }
      }
    });
    return found;
  });
  expect(unknown).toEqual([]);
});
