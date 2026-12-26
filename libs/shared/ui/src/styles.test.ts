// @vitest-environment node
import { posix } from "node:path";
import { expect, it } from "vitest";
import { read, scripts, styleSheets, text } from "./rules.ts";

// A part is a folder under src, other than the themes.
const partSheets = styleSheets().filter(
  (path) => path.includes("/") && !path.startsWith("themes/"),
);

function imports(path: string): string[] {
  const found: string[] = [];
  read(path).walkAtRules("import", (rule) => {
    found.push(posix.join(rule.params.replaceAll(/["']/gu, "")));
  });
  return found;
}

it("lists the sizes, the text classes and then every part's CSS", () => {
  const list = imports("styles.css");
  expect(list.slice(0, 2)).toEqual(["tokens.css", "text.css"]);
  expect(list.slice(2).sort()).toEqual(partSheets);
});

it("lets no part import CSS", () => {
  // Importing a sheet's text with ?raw applies no style.
  const importing = [
    ...scripts().filter(
      (path) =>
        !path.startsWith("../") &&
        /(?:\bimport|\bfrom)\s*\(?\s*["'][^"']*\.css(?:["']|\?(?!raw))/u.test(
          text(path),
        ),
    ),
    ...partSheets.filter((path) => imports(path).length > 0),
  ];
  expect(importing).toEqual([]);
});

// The CSS named colors. transparent and currentColor take no color of their own.
const namedColors =
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".replaceAll(
    " ",
    "|",
  );
const colorCode =
  /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/iu;
const colorName = new RegExp(`(?<![\\w-])(?:${namedColors})(?![\\w-])`, "iu");

it("writes no color outside a theme", () => {
  const found: string[] = [];
  for (const path of styleSheets()) {
    if (path.startsWith("themes/")) continue;
    read(path).walkDecls((declaration) => {
      // A url() holds an icon's shape, whose color a mask never shows.
      const value = declaration.value.replaceAll(/url\("[^"]*"\)/gu, "");
      if (colorCode.test(value) || colorName.test(value)) {
        found.push(`${path}: ${declaration.toString()}`);
      }
    });
  }
  for (const path of scripts()) {
    const code = text(path).replaceAll(/url\("[^"]*"\)/gu, "");
    const written =
      colorCode.exec(code) ??
      new RegExp(
        `(?:color|background|fill|stroke|border\\w*)\\s*[:=]\\s*["'\`](?:${namedColors})\\b`,
        "iu",
      ).exec(code);
    if (written) found.push(`${path}: ${written[0]}`);
  }
  expect(found).toEqual([]);
});

// The library's classes are button, button-* and ui-*. Any other name belongs to
// a product.
const libraryClass = /^(?:button|button-[\w-]+|ui-[\w-]+)$/u;

it("names no product's class", () => {
  const found: string[] = [];
  for (const path of styleSheets()) {
    read(path).walkRules((rule) => {
      // Attribute values may hold dots.
      const selector = rule.selector.replaceAll(/\[[^\]]*\]/gu, "");
      for (const [, name] of selector.matchAll(/\.(-?[a-z_][\w-]*)/giu)) {
        if (name !== undefined && !libraryClass.test(name)) {
          found.push(`${path}: .${name}`);
        }
      }
    });
  }
  for (const path of scripts()) {
    for (const [, list] of text(path).matchAll(/className="([^"]*)"/gu)) {
      for (const name of (list ?? "").split(/\s+/u).filter(Boolean)) {
        if (!libraryClass.test(name)) found.push(`${path}: ${name}`);
      }
    }
    for (const [literal] of text(path).matchAll(
      /\b(?:studio|sign-in)-[a-z][\w-]*/gu,
    )) {
      found.push(`${path}: ${literal}`);
    }
  }
  expect(found).toEqual([]);
});
