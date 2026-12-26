// @vitest-environment node
import { posix } from "node:path";
import { expect, it } from "vitest";
import {
  classLiterals,
  colorLiterals,
  read,
  scripts,
  styleSheets,
  text,
} from "./rules.ts";

// A part is a folder under src, other than the themes.
const partSheets = styleSheets().filter(
  (path) => path.includes("/") && !path.startsWith("themes/"),
);

it("disables skeleton animation for both reduced-motion settings", () => {
  const media = new Set<string>();
  const page = new Set<string>();
  read("skeleton/skeleton.css").walkDecls("animation", (declaration) => {
    const rule = declaration.parent;
    if (declaration.value !== "none" || rule?.type !== "rule") return;
    const parent = rule.parent;
    if (parent?.type === "atrule" && parent.name === "media") {
      if (rule.selector === ".ui-skeleton") media.add(parent.params);
    }
    if (parent?.type === "root") page.add(rule.selector);
  });
  expect(media).toContain("(prefers-reduced-motion: reduce)");
  expect(page).toContain(':root[data-reduced-motion="true"] .ui-skeleton');
});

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

it("keeps the segmented buttons' weight", () => {
  const selectors: string[] = [];
  read("segmented/segmented.css").walkRules((rule) => {
    selectors.push(...rule.selectors.filter((s) => s.includes("button")));
  });
  expect(selectors).not.toEqual([]);
  expect(
    selectors.filter((s) => !/^\.ui-segmented\.ui-segmented\s*>/u.test(s)),
  ).toEqual([]);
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

function writtenColors(source: string, path = "example.tsx"): string[] {
  // A url() holds an icon's shape, whose color a mask never shows.
  const bare = (value: string) => value.replaceAll(/url\("[^"]*"\)/gu, "");
  const code = colorCode.exec(bare(source));
  return [
    ...(code ? [code[0]] : []),
    ...colorLiterals(path, source).filter((value) =>
      colorName.test(bare(value)),
    ),
  ];
}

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
    for (const color of writtenColors(text(path), path)) {
      found.push(`${path}: ${color}`);
    }
  }
  expect(found).toEqual([]);
});

// The library's classes are button, button-* and ui-*. Any other name belongs to
// a product.
const libraryClass = /^(?:button|(?:button|ui)-[\w-]*)$/u;

function productClasses(source: string, path = "example.tsx"): string[] {
  const found = classLiterals(path, source)
    .flatMap((value) => value.split(/\s+/u))
    .filter((name) => name && !libraryClass.test(name));
  for (const [literal] of source.matchAll(
    /\b(?:studio|sign-in)-[a-z][\w-]*/gu,
  )) {
    found.push(literal);
  }
  return found;
}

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
    for (const name of productClasses(text(path), path)) {
      found.push(`${path}: ${name}`);
    }
  }
  expect(found).toEqual([]);
});

// The forms the two checks above must catch, and those they must leave alone.
it.each([
  'const dialogClasses = { sheet: "ui-dialog studio-custom-dialog" } as const;',
  'const a = <i className={className ? `dialog-card ${className}` : "dialog-card"} />;',
  'function toneClassName() { return ["button", "dialog-card"].join(" "); }',
  'const a = <i className={active ? "flex gap-2" : "hidden"} />;',
])("finds a product's class in %s", (source) => {
  expect(productClasses(source)).not.toEqual([]);
});

it.each([
  'const a = <i style={{ border: "1px solid red" }} />;',
  'const a = <i style={{ outline: "2px solid white" }} />;',
  'const a = <i style={{ boxShadow: "0 0 8px black" }} />;',
])("finds a color in %s", (source) => {
  expect(writtenColors(source)).not.toEqual([]);
});

it.each([
  'const a = <Button variant="danger" className={className}>Red team</Button>;',
  'const a = <i className={buttonClassName({ variant: "danger", size })} />;',
  'const a = <i className={tone === "bad" ? "ui-chip" : `ui-chip-${tone}`} />;',
  'function chipClassName(on = "yes") { return [on === "yes" && "ui-chip", `button-${on}`, className].join(" "); }',
  'const a = <i style={{ border: "1px solid var(--color-line)" }} title="Black and white" />;',
  'const a = <svg fill="none" stroke="currentColor" />;',
])("accepts %s", (source) => {
  expect([...productClasses(source), ...writtenColors(source)]).toEqual([]);
});
