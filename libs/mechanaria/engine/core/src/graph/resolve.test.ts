import { describe, expect, it } from "vitest";
import type { Registry } from "../contract/index.ts";
import { engineFields } from "../engine/index.ts";
import {
  resolveGraph,
  type ResolvedGroup,
  type ResolvedModule,
  type SceneTrees,
} from "./index.ts";
import {
  createLamps,
  gameOf,
  lamp,
  library,
  link,
  onTrigger,
  own,
  shown,
  wait,
} from "./stand-ins.test-support.ts";

const node = (id: string, name = id, ...children: object[]) =>
  ({ id, name, children }) as SceneTrees[string]["elements"][number];

const scenes: SceneTrees = {
  table: {
    elements: [
      node("hud", "hud", node("one-lamp", "lamp", node("one-face", "face"))),
      node("two-lamp", "lamp", node("two-face", "face")),
      node("dark-lamp", "lamp", node("shade")),
    ],
  },
};
const element = (id: string) => ({ scene: "table", element: id });

function resolve(frontend: object, groups: Registry = [], trees = scenes) {
  const { library } = createLamps();
  return resolveGraph(
    gameOf(frontend),
    "frontend",
    { libraries: [library, ...groups], systems: [], engineFields },
    trees,
  );
}
/** The module at a path such as `pair.left`. */
function moduleAt(top: ResolvedGroup, path: string): ResolvedModule {
  let at: ResolvedGroup | ResolvedModule | undefined = top;
  for (const name of path.split(".")) {
    at = at && "children" in at ? at.children[name] : undefined;
  }
  if (!at || !("library" in at)) throw new Error(`There is no ${path}.`);
  return at;
}
const places = (problems: readonly { rule: unknown; at: string }[]) =>
  problems.map(({ rule, at }) => `${String(rule)} at ${at}`);

const pair = library("test-pair-frontend", {
  children: {
    left: link("test-lamp-frontend", { settings: { name: "left", ms: 20 } }),
    right: link("test-lamp-frontend", { settings: { name: "right" } }),
  },
  triggers: { play: { finishes: "played" }, end: { finishes: "ended" } },
  exposes: {
    settings: { time: { child: "left", setting: "ms" } },
    children: { second: "right" },
  },
  orchestrations: {
    play: onTrigger("play", wait(1)),
    end: onTrigger("end", wait(1)),
  },
});

describe("a link's overrides", () => {
  const plain = resolve({ children: { pair: link("test-pair-frontend") } }, [
    pair,
  ]);
  const changed = resolve(
    {
      children: {
        pair: link("test-pair-frontend", {
          settings: { time: 70 },
          references: { "right.root": element("two-lamp") },
          orchestrations: {
            end: { ...onTrigger("end", wait(9)), title: "Mine" },
          },
        }),
      },
    },
    [pair],
  );

  it("start from the library's own values, then the defaults", () => {
    expect(moduleAt(plain.top, "pair.left").settings).toEqual({
      name: "left",
      ms: 20,
      speaks: false,
      shows: "shown.lamp",
    });
    expect(moduleAt(plain.top, "pair.right").settings["ms"]).toBe(10);
  });

  it("change one setting, one reference and one orchestration, and nothing else", () => {
    expect(changed.problems).toEqual([]);
    const [before, after] = [plain, changed].map(({ top }) => {
      const group = top.children["pair"] as ResolvedGroup;
      const left = moduleAt(top, "pair.left");
      const right = moduleAt(top, "pair.right");
      return {
        left: [left.settings, left.references],
        right: [right.settings, right.references],
        orchestrations: group.group.orchestrations,
      };
    });
    expect(after).toEqual({
      left: [{ ...before?.left[0], ms: 70 }, {}],
      right: [
        before?.right[0],
        { root: element("two-lamp"), face: element("two-face") },
      ],
      orchestrations: {
        play: before?.orchestrations["play"],
        end: { ...before?.orchestrations["end"], title: "Mine", do: [wait(9)] },
      },
    });
  });

  it("reach a setting of a whole child that is exposed", () => {
    const { top } = resolve(
      {
        children: {
          pair: link("test-pair-frontend", { settings: { "second.ms": 5 } }),
        },
      },
      [pair],
    );
    expect(moduleAt(top, "pair.right").settings["ms"]).toBe(5);
    expect(moduleAt(top, "pair.left").settings["ms"]).toBe(20);
  });

  it("win over those of a library in between, also under another name", () => {
    const outer = library("test-outer-frontend", {
      children: {
        inner: link("test-pair-frontend", {
          settings: { time: 30, "second.ms": 31 },
          references: { "left.click": { sound: "gong" } },
        }),
      },
      exposes: {
        settings: { slow: { child: "inner", setting: "second.ms" } },
        children: { inner: "inner" },
      },
    });
    const { top } = resolve(
      {
        children: {
          outer: link("test-outer-frontend", {
            settings: { "inner.time": 40, slow: 41 },
            references: { "inner.left.click": { sound: "chime" } },
          }),
        },
      },
      [pair, outer],
    );
    const left = moduleAt(top, "outer.inner.left");
    expect(left.settings["ms"]).toBe(40);
    expect(left.references["click"]).toEqual({ sound: "chime" });
    expect(moduleAt(top, "outer.inner.right").settings["ms"]).toBe(41);
  });
});

describe("a reference", () => {
  const one = (references: object, trees = scenes) => {
    const { top, ...rest } = resolve(
      { fields: shown("one"), children: { one: lamp("one", { references }) } },
      [],
      trees,
    );
    return { ...rest, references: moduleAt(top, "one").references };
  };
  const at = (name: string) => `frontend/children/one/references/${name}`;
  const click = { sound: "chime" };

  it("that is not set takes the named part under the module's root", () => {
    const result = one({ root: element("one-lamp"), click });
    expect(result.references).toEqual({
      root: element("one-lamp"),
      face: element("one-face"),
      click,
    });
    expect([...result.problems, ...result.warnings]).toEqual([]);
  });

  it("that is set wins over the named part", () => {
    const result = one({
      root: element("one-lamp"),
      face: { ...element("shade"), note: "It is darker." },
      click,
    });
    expect(result.references["face"]).toMatchObject(element("shade"));
    expect(result.warnings).toEqual([]);
  });

  it("with no match stays unset, and is a warning", () => {
    const result = one({ root: element("dark-lamp"), click });
    expect(result.references).toEqual({ root: element("dark-lamp"), click });
    expect(result.problems).toEqual([]);
    expect(places(result.warnings)).toEqual([`30 at ${at("face")}`]);
    expect(result.warnings[0]?.message).toContain('"face"');
  });

  it("with nothing to look under stays unset, as a root or a sound does", () => {
    const result = one({});
    expect(result.references).toEqual({});
    expect(result.problems).toEqual([]);
    expect(places(result.warnings)).toEqual([
      `30 at ${at("root")}`,
      `30 at ${at("face")}`,
      `30 at ${at("click")}`,
    ]);
  });

  it("takes the nearest part, and none when two are as near", () => {
    const deep = (...children: object[]) => ({
      table: { elements: [node("lamp", "lamp", ...children)] },
    });
    const root = element("lamp");
    const nearest = one(
      { root, click },
      deep(node("box", "box", node("far", "face")), node("near", "face")),
    );
    expect(nearest.references["face"]).toEqual(element("near"));
    const two = one(
      { root, click },
      deep(node("a", "face"), node("b", "face")),
    );
    expect(two.references["face"]).toBeUndefined();
    expect(two.warnings[0]?.message).toContain("2");
  });

  it.each([
    ["an element that its scene lacks", element("gone"), "element"],
    [
      "a scene that nobody passed in",
      { scene: "table", element: "x" },
      "scene",
      {},
    ],
  ])(
    "to %s is a problem, and nothing takes its place",
    (_, face, where, trees = scenes) => {
      const root = where === "element" ? element("one-lamp") : face;
      const result = one(
        where === "element" ? { root, face, click } : { root, click },
        trees,
      );
      const name = where === "element" ? "face" : "root";
      expect(places(result.problems)).toEqual([`18 at ${at(name)}/${where}`]);
      expect(result.references["face"]).not.toEqual(element("one-face"));
      // What cannot be found under a missing root is not one more thing to fix.
      expect(result.warnings).toEqual([]);
    },
  );
});

/** A library that holds a group of its own. */
const box = library("test-box-frontend", {
  children: { inner: own({ children: { it: link("test-lamp-frontend") } }) },
});

it("says where the document can set a reference, however deep the module is", () => {
  const { warnings } = resolve(
    {
      children: {
        pair: link("test-pair-frontend"),
        box: link("test-box-frontend"),
        mine: own({
          children: { deep: own({ children: { it: lamp("lamp") } }) },
        }),
      },
    },
    [pair, box],
  );
  const roots = places(warnings).filter((place) => place.endsWith("root"));
  expect(roots).toEqual([
    "30 at frontend/children/pair/references/left.root",
    "30 at frontend/children/pair/references/right.root",
    "30 at frontend/children/box/references/inner.it.root",
    "30 at frontend/children/mine/group/children/deep/group/children/it/references/root",
  ]);
});

it("reports a library that a group of a library links to and that is not registered", () => {
  const holds = (name: string, it: object) =>
    library(name, { children: { deep: own({ children: { it } }) } });
  const gone = holds("test-holds-gone-frontend", link("test-gone-frontend"));
  const old = holds("test-holds-old-frontend", {
    ...link("test-pair-frontend"),
    version: "0.2.0",
  });
  const outer = library("test-outer-frontend", {
    children: { gone: link("test-holds-gone-frontend") },
  });
  const { problems } = resolve(
    {
      children: {
        outer: link("test-outer-frontend"),
        mine: own({ children: { old: link("test-holds-old-frontend") } }),
      },
    },
    [pair, gone, old, outer],
  );
  // The document can only change the link that leads there.
  expect(places(problems)).toEqual([
    "13 at frontend/children/outer/library",
    "13 at frontend/children/mine/group/children/old/library",
  ]);
  expect(problems.map(({ message }) => message)).toEqual([
    'Inside it, "gone.deep.it" needs test-gone-frontend 0.1.0, which the registry does not have.',
    'Inside it, "deep.it" needs test-pair-frontend 0.2.0, which the registry does not have.',
  ]);
});

it.each([
  ["sound", { click: { sound: "gong" } }, "click/sound"],
  ["scene", { root: { scene: "unlisted", element: "one-lamp" } }, "root/scene"],
])(
  "reports once a %s that a library group names and the game lacks",
  (_, references, end) => {
    const box = library("test-named-frontend", {
      children: { it: link("test-lamp-frontend", { references }) },
    });
    // The scene has a tree, so only the document says that it is not in the game.
    const { problems } = resolve(
      { children: { box: link("test-named-frontend") } },
      [box],
      { ...scenes, unlisted: { elements: [node("one-lamp")] } },
    );
    expect(problems.map(({ rule }) => rule)).toEqual([18]);
    expect(problems[0]?.at).toMatch(/^frontend\/children\/box\//);
    expect(problems[0]?.at.endsWith(end)).toBe(true);
  },
);

it("reports every problem of the document and of its references together", () => {
  const { problems } = resolve(
    {
      children: {
        gone: link("test-gone-frontend"),
        old: { ...link("test-pair-frontend"), version: "0.2.0" },
        pair: link("test-pair-frontend", {
          references: { "left.root": element("gone") },
          orchestrations: { stop: onTrigger("end", wait(1)) },
        }),
      },
      orchestrations: {
        reach: {
          title: "Reach in",
          do: [{ block: "call", target: "pair.left", trigger: "move" }],
        },
      },
    },
    [pair],
  );
  expect(places(problems)).toEqual([
    "13 at frontend/children/gone/library",
    "13 at frontend/children/old/version",
    "14 at frontend/children/pair/orchestrations/stop",
    "6 at frontend/orchestrations/reach/do/0/target",
    "18 at frontend/children/pair/references/left.root/element",
  ]);
});

it("knows the fields of everything inside, each once", () => {
  const { fields } = resolve(
    { fields: shown("top"), children: { pair: link("test-pair-frontend") } },
    [pair],
  );
  expect(Object.keys(fields)).toEqual(["shown.top", "shown.lamp"]);
});
