import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("takes every color from the theme", () => {
  const color = document.createElement("span").style;
  const root = import.meta.dirname;
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".css"),
  );
  for (const file of files) {
    const css = readFileSync(join(root, file), "utf8").replace(
      /\/\*[\s\S]*?\*\//gu,
      "",
    );
    for (const declaration of css.matchAll(
      /(?:\{|;)\s*[-\w]+\s*:\s*([^;{}]+)/gu,
    )) {
      const value = declaration[1] ?? "";
      expect(value, file).not.toMatch(
        /#[\da-f]+\b|\b(?:rgba?|hsla?|hwb|(?:ok)?lab|(?:ok)?lch|color|light-dark|device-cmyk)\(/iu,
      );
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
