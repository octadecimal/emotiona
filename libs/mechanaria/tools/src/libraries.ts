// The one table of Mechanaria's libraries: where each type lives, what it is called,
// how it is tagged and what it may import. The lint rule, the layout check and the
// command that makes a library all read it.

export const types = [
  "core",
  "systems",
  "module",
  "group",
  "game",
  "app",
  "tools",
] as const;
export type LibraryType = (typeof types)[number];

export type Side = "frontend" | "backend" | "shared";

export interface Library {
  readonly type: LibraryType;
  readonly side: Side;
  /** The Nx project, the npm package and the name a document links to. */
  readonly name: string;
  /** Relative to the workspace root, with forward slashes. */
  readonly folder: string;
}

const readsPackages = "product:shared";

/** The tags that a library of each type may import, besides the limits by side. */
export const mayImport: Readonly<Record<LibraryType, readonly string[]>> = {
  core: [],
  systems: ["type:core"],
  module: ["type:core", readsPackages],
  group: ["type:core", "type:module"],
  game: ["type:core"],
  app: [
    "type:core",
    "type:systems",
    "type:module",
    "type:group",
    "type:game",
    readsPackages,
  ],
  tools: [],
};

const word = "[a-z0-9]+(?:-[a-z0-9]+)*";
const named: readonly (readonly [LibraryType, RegExp])[] = [
  ["core", /^libs\/mechanaria\/engine\/core$/],
  ["systems", /^libs\/mechanaria\/engine\/(?<side>frontend|backend)$/],
  [
    "module",
    new RegExp(
      `^libs/mechanaria/modules/(?<name>${word})/(?<side>frontend|backend)$`,
    ),
  ],
  [
    "group",
    new RegExp(
      `^libs/mechanaria/groups/(?<name>${word})/(?<side>frontend|backend)$`,
    ),
  ],
  // With a side at its end, a game could have the package name of a module.
  [
    "game",
    new RegExp(
      `^libs/mechanaria/games/(?<name>${word})(?<!-(?:frontend|backend))$`,
    ),
  ],
  ["app", /^apps\/mechanaria\/(?<name>client|server)$/],
  ["tools", /^libs\/mechanaria\/tools$/],
];

/** Package names that a module, a group or a game cannot take. */
const taken = [
  "mechanaria-engine-core",
  "mechanaria-engine-frontend",
  "mechanaria-engine-backend",
  "mechanaria-tools",
  "mechanaria-client",
  "mechanaria-server",
];

/** The library that belongs in a folder, or undefined when no library does. */
export function libraryAt(folder: string): Library | undefined {
  const library = librarySaidBy(folder);
  const isNamed = ["module", "group", "game"].includes(library?.type ?? "");
  return library && isNamed && taken.includes(library.name)
    ? undefined
    : library;
}

function librarySaidBy(folder: string): Library | undefined {
  for (const [type, pattern] of named) {
    const match = pattern.exec(folder);
    if (!match) continue;
    const { name = "", side } = match.groups ?? {};
    switch (type) {
      case "core":
        return { type, side: "shared", name: "mechanaria-engine-core", folder };
      case "tools":
        return { type, side: "shared", name: "mechanaria-tools", folder };
      case "systems":
        return {
          type,
          side: side as Side,
          name: `mechanaria-engine-${side}`,
          folder,
        };
      case "module":
      case "group":
        return {
          type,
          side: side as Side,
          name: `mechanaria-${name}-${side}`,
          folder,
        };
      case "game":
        return { type, side: "shared", name: `mechanaria-${name}`, folder };
      case "app":
        return {
          type,
          side: name === "client" ? "frontend" : "backend",
          name: `mechanaria-${name}`,
          folder,
        };
    }
  }
  return undefined;
}

export function tagsOf({ type, side }: Library): readonly string[] {
  return ["product:mechanaria", `type:${type}`, `side:${side}`];
}
