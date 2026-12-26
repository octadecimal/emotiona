import type {
  Child,
  Fields,
  Group,
  Link,
  ModuleContext,
  ModuleLibrary,
  Problem,
  ReferenceTarget,
} from "../contract/index.ts";
import {
  checkGraph,
  circularLinks,
  fieldsDeclaredIn,
  groupOf,
  linkedLibrary,
  own,
  type Game,
  type GraphSide,
  type World,
} from "../document/index.ts";
import {
  elementWith,
  nearestParts,
  type SceneNode,
  type SceneTrees,
} from "./scene-tree.ts";

/** Where the document holds something. */
export interface Place {
  /** The thing itself, or the link through which the document has it. */
  readonly at: string;
  /** For something inside a link, the path from there, as in `counter.`. */
  readonly inside?: string;
}

/** A module with everything that its links and the scenes give it. */
export interface ResolvedModule {
  readonly place: Place;
  readonly library: ModuleLibrary;
  readonly settings: ModuleContext["settings"];
  readonly references: ModuleContext["references"];
}

/** A group with every link inside it followed. */
export interface ResolvedGroup {
  readonly place: Place;
  /** With the orchestrations of its link in place. */
  readonly group: Group;
  readonly children: Readonly<Record<string, ResolvedModule | ResolvedGroup>>;
}

/** One graph of a game document as plain data, before anything runs. */
export interface ResolvedGraph {
  readonly top: ResolvedGroup;
  /** The model fields that everything in the graph declares. */
  readonly fields: Fields;
  /** Any of these keeps the graph from running, and `top` is then not complete. */
  readonly problems: readonly Problem[];
  /** References that stay unset. */
  readonly warnings: readonly Problem[];
}

/** The rules in schemas/RULES.md that need every link followed. */
const isRegistered = 13;
const isThere = 18;
const isSet = 30;

type ElementTarget = Extract<ReferenceTarget, { element: string }>;

type Entries<Value> = readonly (readonly [name: string, value: Value])[];

/** What the links around a child say about it, the outermost last, so that it wins. */
interface Overrides {
  readonly settings: Entries<string | number | boolean>;
  readonly references: Entries<ReferenceTarget>;
}

/** Checks one graph of the document, and works out what each of its modules is given. */
export function resolveGraph(
  game: Game,
  side: GraphSide,
  world: World,
  scenes: SceneTrees,
): ResolvedGraph {
  const problems = checkGraph(game, side, world);
  const warnings: Problem[] = [];
  // The check has reported each circle. Following one would never end.
  if (circularLinks(game[side], side, world).length > 0) {
    const top = { place: { at: side }, group: game[side], children: {} };
    return { top, fields: {}, problems, warnings };
  }

  const resolveGroup = (
    group: Group,
    outside: Overrides,
    place: Place,
  ): ResolvedGroup => {
    const children: Record<string, ResolvedModule | ResolvedGroup> = {};
    for (const [name, child] of Object.entries(group.children)) {
      const inner = within(group, outside, name);
      const resolved = resolveChild(name, child, inner, place);
      if (resolved) children[name] = resolved;
    }
    return { place, group, children };
  };

  const resolveChild = (
    name: string,
    child: Child,
    outside: Overrides,
    { at, inside }: Place,
  ): ResolvedModule | ResolvedGroup | undefined => {
    const here = `${at}/children/${name}`;
    // Inside a link, the document holds nothing but that link.
    const linked =
      inside === undefined ? undefined : { at, inside: `${inside}${name}.` };
    if ("group" in child) {
      return resolveGroup(
        child.group,
        outside,
        linked ?? { at: `${here}/group` },
      );
    }

    const overrides: Overrides = {
      settings: [...Object.entries(child.settings), ...outside.settings],
      references: [...Object.entries(child.references), ...outside.references],
    };
    const place = linked ?? { at: here, inside: "" };
    const group = groupOf(child, world);
    if (group) return resolveGroup(group, overrides, place);

    const library = linkedLibrary(child, world);
    if (!library || !("descriptor" in library)) {
      // The check of the document sees its own links, and not those inside a library.
      if (inside !== undefined) {
        problems.push(notRegistered(child, at, `${inside}${name}`));
      }
      return undefined;
    }
    const settings = Object.fromEntries([
      ...Object.entries(library.descriptor.settings).map(
        ([setting, { default: value }]) => [setting, value] as const,
      ),
      ...overrides.settings,
    ]);
    const references = resolveReferences(
      library,
      Object.fromEntries(overrides.references),
      `${place.at}/references/${place.inside}`,
    );
    return { place, library, settings, references };
  };

  const resolveReferences = (
    { descriptor }: ModuleLibrary,
    set: Readonly<Record<string, ReferenceTarget>>,
    at: string,
  ): ModuleContext["references"] => {
    const references: Record<string, ReferenceTarget> = {};
    const root = own(set, "root");
    const under = root && "element" in root ? find(root) : undefined;
    for (const [name, reference] of Object.entries(descriptor.references)) {
      const target = own(set, name);
      if (target) {
        references[name] = target;
        const problem = notFound(target, `${at}${name}`);
        if (problem) problems.push(problem);
        continue;
      }
      const part = "part" in reference ? reference.part : undefined;
      // A root that is missing is one problem, and not one more for each part.
      if (part && root && !under) continue;
      const parts = part && under ? nearestParts(part, under) : [];
      const [found, another] = parts;
      if (found && !another && root && "scene" in root) {
        references[name] = { scene: root.scene, element: found.id };
        continue;
      }
      const why = !part
        ? ""
        : !under
          ? " The root is not set either."
          : another
            ? ` ${parts.length} parts called "${part}" are as near to the root.`
            : ` Nothing under the root is called "${part}".`;
      const message = `The ${reference.kind} "${name}" is not set.${why}`;
      warnings.push({ rule: isSet, at: `${at}${name}`, message });
    }
    return references;
  };

  const find = (target: ElementTarget): SceneNode | undefined => {
    const tree = own(scenes, target.scene);
    return tree && elementWith(target.element, tree.elements);
  };

  const notFound = (
    target: ReferenceTarget,
    at: string,
  ): Problem | undefined => {
    // The check of the document knows every sound and scene that the game has.
    if ("sound" in target || find(target)) return undefined;
    const { scene, element } = target;
    return own(scenes, scene)
      ? {
          rule: isThere,
          at: `${at}/element`,
          message: `The scene "${scene}" has no element "${element}".`,
        }
      : {
          rule: isThere,
          at: `${at}/scene`,
          message: `Nobody gave the tree of the scene "${scene}".`,
        };
  };

  const top = resolveGroup(
    game[side],
    { settings: [], references: [] },
    { at: side },
  );
  return {
    top,
    fields: fieldsDeclaredIn(game[side], world),
    problems,
    warnings,
  };
}

/** For a link inside a library. The document can only change its own link, at `at`. */
function notRegistered(
  { library, version }: Link,
  at: string,
  path: string,
): Problem {
  return {
    rule: isRegistered,
    at: `${at}/library`,
    message: `Inside it, "${path}" needs ${library} ${version}, which the registry does not have.`,
  };
}

/** What is meant for one child, by the names the child itself uses. */
function within(
  { exposes }: Group,
  { settings, references }: Overrides,
  child: string,
): Overrides {
  return {
    settings: settings.flatMap(([name, value]) => {
      const exposed = own(exposes.settings, name);
      if (exposed) {
        return exposed.child === child ? [[exposed.setting, value]] : [];
      }
      // The rest belong to a child that is exposed whole, as in `counter.time`.
      const [first = "", ...rest] = name.split(".");
      return own(exposes.children, first) === child
        ? [[rest.join("."), value]]
        : [];
    }),
    references: references.flatMap(([name, target]) =>
      name.startsWith(`${child}.`)
        ? [[name.slice(child.length + 1), target]]
        : [],
    ),
  };
}
