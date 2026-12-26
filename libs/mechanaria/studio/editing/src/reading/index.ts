// What a document means: the module tree, the model fields and what is wrong.
import type {
  Child,
  ModuleDescriptor,
  ReferenceTarget,
  Setting,
} from "mechanaria-engine-core/contract";
import { published } from "mechanaria-engine-core/contract";
import {
  faceOfGroup,
  linkedLibrary,
  own,
  settingBehind,
  type Face,
  type Game,
  type World,
} from "mechanaria-engine-core/document";
import { gameCheck } from "mechanaria-engine-core/game-check";
import {
  resolveGraph,
  type ResolvedGroup,
  type ResolvedModule,
} from "mechanaria-engine-core/graph";
import type { MathFacts } from "mechanaria-engine-core/math";
import type {
  ModuleNode,
  Reading,
  ReferenceRow,
  SettingRow,
} from "../document/index.ts";
import type { StudioScene } from "../scenes/index.ts";

export interface ReadParts {
  readonly game: Game;
  readonly world: World;
  readonly math: MathFacts;
  readonly scenes: Readonly<Record<string, StudioScene>>;
}

type Resolved = ResolvedModule | ResolvedGroup;
type Value = SettingRow["value"];

/** The same thing in the graph three ways, to tell where each value comes from. */
interface Views {
  /** As the game runs. */
  readonly is: Resolved;
  /** Without any setting that the game sets. */
  readonly standard: Resolved | undefined;
  /** Without scenes, so that no part is found by its name. */
  readonly linked: Resolved | undefined;
}

export function read({ game, world, math, scenes }: ReadParts): Reading {
  const { top, fields } = resolveGraph(game, "frontend", world, scenes);
  const { errors, warnings } = gameCheck({
    game,
    side: "frontend",
    world,
    math,
    scenes,
  });
  const views: Views = {
    is: top,
    standard: resolveGraph(withoutSettings(game), "frontend", world, scenes)
      .top,
    linked: resolveGraph(game, "frontend", world, {}).top,
  };
  return {
    top: nodeOf(views, { kind: "game", title: game.title }, game, world),
    systems: world.systems,
    fields: { ...world.engineFields, ...fields },
    graph: top,
    world,
    math,
    errors,
    warnings,
  };
}

/** The game with its links setting nothing. What libraries set inside stays. */
function withoutSettings(game: Game): Game {
  const strip = (group: Game["frontend"]): Game["frontend"] => ({
    ...group,
    children: Object.fromEntries(
      Object.entries(group.children).map(([name, child]): [string, Child] => [
        name,
        "group" in child
          ? { ...child, group: strip(child.group) }
          : { ...child, settings: {} },
      ]),
    ),
  });
  return { ...game, frontend: strip(game.frontend) };
}

/** What a node is, besides what its place in the graph says. */
interface Heading {
  readonly kind: ModuleNode["kind"];
  readonly title: string;
  readonly about?: string;
  readonly library?: NonNullable<ModuleNode["library"]>;
}

function childViews(views: Views, name: string): Views | undefined {
  const inside = (of: Resolved | undefined) =>
    of && "children" in of ? own(of.children, name) : undefined;
  const is = inside(views.is);
  return (
    is && {
      is,
      standard: inside(views.standard),
      linked: inside(views.linked),
    }
  );
}

function headingOf(name: string, child: Child, world: World): Heading {
  if ("group" in child) return { kind: "group", title: child.title };
  const library = linkedLibrary(child, world);
  if (!library) return { kind: "module", title: child.title ?? name };
  const { title, about, version } = published(library);
  return {
    kind: "descriptor" in library ? "module" : "group",
    title: child.title ?? title,
    about,
    library: { name: child.library, version },
  };
}

/** The values that the game itself writes for the link of a child. */
interface Written {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly references: Readonly<Record<string, ReferenceTarget>>;
}

/** The link of the game at a place, as in `frontend/children/hud`. */
function writtenAt(game: Game, at: string): Written | undefined {
  // Every third step is a name: `frontend/children/<name>/group/children/<name>`.
  const names = at.split("/").filter((_, index) => index % 3 === 2);
  const last = names.pop() ?? "";
  let group = game.frontend;
  for (const name of names) {
    const child = own(group.children, name);
    if (!child || !("group" in child)) return undefined;
    group = child.group;
  }
  const child = own(group.children, last);
  return child && "library" in child ? child : undefined;
}

function nodeOf(
  views: Views,
  heading: Heading,
  game: Game,
  world: World,
): ModuleNode {
  const { is } = views;
  const { place } = is;
  const inside = place.inside !== undefined && place.inside !== "";
  const node = { path: place.path, ...heading, inside };

  if ("library" in is) {
    const { descriptor } = is.library;
    return {
      ...node,
      face: { ...descriptor, children: {} },
      drawnByCode: descriptor.drawnByCode,
      settings: moduleSettings(views, descriptor, game),
      references: moduleReferences(views, descriptor, game),
      orchestrations: [],
      children: [],
    };
  }

  const children = Object.entries(is.group.children).flatMap(
    ([name, child]) => {
      const found = childViews(views, name);
      return found
        ? [
            {
              name,
              node: nodeOf(found, headingOf(name, child, world), game, world),
            },
          ]
        : [];
    },
  );
  const face = faceOfGroup(is.group, world);
  return {
    ...node,
    face,
    drawnByCode: [],
    settings: groupSettings(views, is, face, game, world),
    references: children.flatMap(({ name, node: child }) =>
      child.references.map((row) => ({
        ...row,
        name: `${name}.${row.name}`,
      })),
    ),
    orchestrations: Object.entries(is.group.orchestrations).map(
      ([name, { title }]) => ({
        at: `${place.at}/orchestrations/${place.inside ?? ""}${name}`,
        title,
      }),
    ),
    children: children.map((child) => child.node),
  };
}

/** A setting's row. It can be set where the game has the link itself. */
function settingRow(
  name: string,
  setting: Setting,
  value: Value,
  standard: Value,
  place: Resolved["place"],
  written: string | undefined,
): SettingRow {
  const settable = place.inside === "";
  return {
    name,
    setting,
    value,
    standard,
    changed: settable ? written !== undefined : value !== standard,
    ...(settable && { at: { link: place.at, name: written ?? name } }),
  };
}

function moduleSettings(
  { is, standard }: Views,
  descriptor: ModuleDescriptor,
  game: Game,
): SettingRow[] {
  if (!("library" in is)) return [];
  const written = writtenAt(game, is.place.at);
  return Object.entries(descriptor.settings).flatMap(([name, setting]) => {
    const value = own(is.settings, name);
    const usual =
      standard && "library" in standard
        ? own(standard.settings, name)
        : undefined;
    return value === undefined || usual === undefined
      ? []
      : [
          settingRow(
            name,
            setting,
            value,
            usual,
            is.place,
            own(written?.settings, name) === undefined ? undefined : name,
          ),
        ];
  });
}

/** The value of a setting that a group exposes, from the module that has it. */
function behind(
  from: Resolved | undefined,
  path: readonly string[],
): Value | undefined {
  const [first = "", ...rest] = path;
  if (!from) return undefined;
  if ("library" in from) return own(from.settings, first);
  return behind(own(from.children, first), rest);
}

function groupSettings(
  { is, standard }: Views,
  { group, place }: ResolvedGroup,
  face: Face,
  game: Game,
  world: World,
): SettingRow[] {
  const written = Object.keys(writtenAt(game, place.at)?.settings ?? {});
  return Object.entries(face.settings).flatMap(([name, setting]) => {
    const real = settingBehind(group, name, world);
    const path = real.split(".");
    const value = behind(is, path);
    const usual = behind(standard, path);
    // A link may write the setting by another of its names.
    const key = written.find(
      (other) => settingBehind(group, other, world) === real,
    );
    return value === undefined || usual === undefined
      ? []
      : [settingRow(name, setting, value, usual, place, key)];
  });
}

function moduleReferences(
  { is, linked }: Views,
  descriptor: ModuleDescriptor,
  game: Game,
): ReferenceRow[] {
  if (!("library" in is)) return [];
  const { at, inside = "" } = is.place;
  const written = writtenAt(game, at);
  return Object.entries(descriptor.references).map(([name, reference]) => {
    const target = own(is.references, name);
    const key = `${inside}${name}`;
    const from = own(written?.references, key)
      ? "game"
      : !target
        ? "unset"
        : linked && "library" in linked && own(linked.references, name)
          ? "library"
          : "name";
    return {
      name,
      reference,
      ...(target && { target }),
      from,
      at: { link: at, name: key },
    };
  });
}

/** The node of the tree with this path. */
export function nodeAt(top: ModuleNode, path: string): ModuleNode | undefined {
  if (top.path === path) return top;
  for (const child of top.children) {
    const found = nodeAt(child, path);
    if (found) return found;
  }
  return undefined;
}

/** What the game could set a setting back to, at a link it has. */
export function standardAt(
  top: ModuleNode,
  { link, name }: { readonly link: string; readonly name: string },
): Value | undefined {
  const row = top.settings.find(
    (one) => one.at?.link === link && one.name === name,
  );
  if (row) return row.standard;
  for (const child of top.children) {
    const found = standardAt(child, { link, name });
    if (found !== undefined) return found;
  }
  return undefined;
}
