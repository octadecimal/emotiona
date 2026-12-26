import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("takes every color from the theme", () => {
  const color = document.createElement("span").style;
  const root = import.meta.dirname;
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" });
  const files = paths.filter((name) => name.endsWith(".css"));
  const colorCode =
    /#[\da-f]+\b|\b(?:rgba?|hsla?|hwb|(?:ok)?lab|(?:ok)?lch|color|light-dark|device-cmyk)\(/iu;
  const entry = readFileSync(join(root, "styles.css"), "utf8");
  expect(
    [...entry.matchAll(/@import "\.\/([^"]+)";/gu)]
      .map((match) => match[1])
      .sort(),
  ).toEqual(
    files
      .filter((file) => file !== "styles.css")
      .map((file) => file.replaceAll("\\", "/"))
      .sort(),
  );
  for (const file of paths.filter((path) => path.endsWith(".tsx"))) {
    const source = ts.createSourceFile(
      file,
      readFileSync(join(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function check(node: ts.Node) {
      if (ts.isStringLiteralLike(node)) {
        expect(node.text, file).not.toMatch(colorCode);
        const parent = node.parent;
        if (
          parent &&
          ((ts.isPropertyAssignment(parent) &&
            /^(?:color|background(?:Color)?|fill|stroke|stopColor|border(?:Top|Right|Bottom|Left)?(?:Color)?|(?:box|text)Shadow|outline(?:Color)?)$/u.test(
              parent.name.getText(source),
            )) ||
            (ts.isJsxAttribute(parent) &&
              /^(?:color|fill|stroke|stopColor)$/u.test(
                parent.name.getText(source),
              )))
        ) {
          for (const [word] of node.text
            .replace(/--[\w-]+/gu, "")
            .matchAll(/\b[a-z]+\b/giu)) {
            if (
              /^(?:transparent|currentcolor|inherit|initial|unset|revert)$/iu.test(
                word,
              )
            )
              continue;
            color.color = "";
            color.color = word;
            expect(color.color, `${file}: ${node.text}`).toBe("");
          }
        }
      }
      ts.forEachChild(node, check);
    }
    check(source);
  }
  for (const file of files) {
    const css = readFileSync(join(root, file), "utf8").replace(
      /\/\*[\s\S]*?\*\//gu,
      "",
    );
    for (const declaration of css.matchAll(
      /(?:\{|;)\s*[-\w]+\s*:\s*([^;{}]+)/gu,
    )) {
      const value = declaration[1] ?? "";
      expect(value, file).not.toMatch(colorCode);
      for (const word of value
        .replace(/--[\w-]+/gu, "")
        .matchAll(/\b[a-z]+\b/giu)) {
        if (
          [
            "transparent",
            "currentcolor",
            "inherit",
            "initial",
            "unset",
            "revert",
          ].includes(word[0].toLowerCase())
        )
          continue;
        color.color = "";
        color.color = word[0];
        expect(color.color, `${file}: ${value}`).toBe("");
      }
    }
  }
});
