import { describe, expect, it } from "vitest";
import { libraryAt, mayImport, tagsOf } from "./libraries.ts";
import { libraryFiles, requiredPackages } from "./library-files.ts";

const studio = [
  ["libs/mechanaria/studio/editing", "editing", "shared", "-editing"],
  ["libs/mechanaria/studio/preview", "preview", "frontend", "-preview"],
  ["libs/mechanaria/studio/parts", "parts", "frontend", "-parts"],
  ["libs/mechanaria/studio/views/mode-map", "view", "frontend", "-mode-map"],
  ["apps/mechanaria/studio", "studio", "frontend", ""],
] as const;

function libraryIn(folder: string) {
  const library = libraryAt(folder);
  if (!library) throw new Error(`No library belongs in ${folder}`);
  return library;
}

describe("the studio's libraries", () => {
  it.each(studio)("in %s", (folder, type, side, name) => {
    const library = libraryIn(folder);
    expect(library).toMatchObject({ type, side, folder });
    expect(library.name).toBe(`mechanaria-studio${name}`);
    expect(tagsOf(library)).toEqual([
      "product:mechanaria",
      `type:${type}`,
      `side:${side}`,
    ]);
  });

  it.each([
    "libs/mechanaria/studio",
    "libs/mechanaria/studio/views",
    "libs/mechanaria/studio/shell",
    "libs/mechanaria/studio/views/parts",
    "libs/mechanaria/studio/views/rail-frontend",
    "libs/mechanaria/studio/views/frontend",
    "libs/mechanaria/studio/views/backend",
    "libs/mechanaria/games/studio-rail",
  ])("do not include %s", (folder) => {
    expect(libraryAt(folder)).toBeUndefined();
  });

  it("keep a view from the core, the preview and other views", () => {
    expect(mayImport.view).toEqual([
      "type:editing",
      "type:parts",
      "product:shared",
    ]);
    expect(mayImport.parts).toEqual(["product:shared"]);
    expect(mayImport.editing).toEqual(["type:core"]);
  });
});

describe("React", () => {
  const react = ["react", "react-dom"];

  it.each([
    "libs/mechanaria/studio/parts",
    "libs/mechanaria/studio/views/rail",
    "apps/mechanaria/studio",
  ])("is in %s, with its settings", (folder) => {
    const library = libraryIn(folder);
    expect(requiredPackages(library).dependencies).toMatchObject({
      react: "19.3.1",
      "react-dom": "19.3.1",
    });
    const files = libraryFiles(library);
    expect(files["tsconfig.json"]).toContain("tsconfig/react.json");
    expect(files["tsconfig.src.json"]).toContain("src/**/*.test.tsx");
    expect(files["vitest.config.mjs"]).toContain("vitest-react");
  });

  it.each([
    "libs/mechanaria/engine/core",
    "libs/mechanaria/modules/reels/frontend",
    "apps/mechanaria/client",
    "libs/mechanaria/studio/editing",
    "libs/mechanaria/studio/preview",
  ])("is not in %s", (folder) => {
    const library = libraryIn(folder);
    const required = requiredPackages(library);
    const listed = [
      ...Object.keys(required.dependencies),
      ...Object.keys(required.devDependencies),
    ];
    expect(listed.filter((name) => react.includes(name))).toEqual([]);
    expect(libraryFiles(library)["tsconfig.json"]).not.toContain("react");
  });

  it("leaves the studio's server folder to Node", () => {
    const files = libraryFiles(libraryIn("apps/mechanaria/studio"));
    expect(files["server/tsconfig.json"]).toContain("tsconfig/backend.json");
    expect(files["project.json"]).toContain(
      "tsc --project server/tsconfig.json",
    );
  });
});
