import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pocketTable from "@slotbench/scene/fixtures/pocket-table.json" with { type: "json" };
import {
  defineGroup,
  defineModule,
  libraryGroupSchema,
  moduleDescriptorSchema,
  published,
  referenceTargetSchema,
  systemDescriptorSchema,
} from "mechanaria-engine-core/contract";
import { engineFields } from "mechanaria-engine-core/engine";
import { resolveGraph } from "mechanaria-engine-core/graph";
import { assetManifestSchema } from "mechanaria-engine-core/systems/frontend/assets";
import { readScene } from "mechanaria-engine-frontend/scene";
import { describe, expect, it } from "vitest";
import { child, gameOf, withChildren } from "./workbench/library-game.ts";

const libraries = new URL("../../../../libs/mechanaria/", import.meta.url);
const game = new URL("games/pocket-lines/", libraries);
const drafts = new URL("engine/core/schemas/samples/valid/", libraries);
const json = (url: URL) => JSON.parse(readFileSync(url, "utf8")) as unknown;

const scene = readScene(pocketTable);
const sharedFixture = (name: string) =>
  fileURLToPath(import.meta.resolve(`@slotbench/scene/fixtures/${name}`));
const { images } = assetManifestSchema.parse(
  json(new URL("assets/manifest.json", game)),
);
const elements = scene.elements.flatMap(withChildren);

it("has a file of the right size for each image of the scene, and no other", () => {
  const shown = elements.flatMap(({ image }) => (image ? [image] : []));
  const used = new Set<string>();
  for (const { id, width, height } of shown) {
    const file = images[id]?.levels[0]?.file ?? `no file for ${id}`;
    const png = readFileSync(new URL(`assets/${file}`, game));
    // Keep the game's image assets identical to the shared scene fixture's copy.
    expect(png.equals(readFileSync(sharedFixture(file)))).toBe(true);
    // A PNG file has its width and height at bytes 16 and 20.
    expect([id, png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
      id,
      width,
      height,
    ]);
    used.add(file);
  }
  expect(Object.keys(images).sort()).toEqual(
    [...new Set(shown.map(({ id }) => id))].sort(),
  );
  const files = readdirSync(new URL("assets/images/", game));
  expect(files.map((name) => `images/${name}`).sort()).toEqual(
    [...used].sort(),
  );
});

it("has every element that the draft game and its three groups name", () => {
  const { frontend } = json(new URL("games/pocket-lines.json", drafts)) as {
    frontend: {
      children: Record<
        string,
        { library: string; references: Record<string, unknown> }
      >;
    };
  };
  const draft = (kind: string, library: string) =>
    json(
      new URL(
        `frontend/${kind}/${library.replace(/^mechanaria-|-frontend$/g, "")}.json`,
        drafts,
      ),
    );
  const missing: string[] = [];

  for (const { library, references } of Object.values(frontend.children)) {
    const group = libraryGroupSchema.parse(draft("groups", library));
    for (const [child, link] of Object.entries(group.children)) {
      if (!("library" in link)) continue;
      const descriptor = moduleDescriptorSchema.parse(
        draft("modules", link.library),
      );
      const target = (name: string) => {
        const pointsTo = referenceTargetSchema
          .optional()
          .parse(references[`${child}.${name}`]);
        return pointsTo && "element" in pointsTo
          ? elements.find(({ id }) => id === pointsTo.element)
          : undefined;
      };
      const root = target("root");
      const below = root?.children.flatMap(withChildren) ?? [];
      for (const [name, reference] of Object.entries(descriptor.references)) {
        if (reference.kind !== "element") continue;
        const found =
          target(name) ?? below.find((one) => one.name === reference.part);
        if (!found) missing.push(`${child}.${name}`);
      }
    }
  }
  expect(missing).toEqual([]);
});

describe("the workbench", () => {
  const samples = (folder: string) =>
    readdirSync(new URL(`frontend/${folder}/`, drafts)).map((file) =>
      json(new URL(`frontend/${folder}/${file}`, drafts)),
    );
  const modules = samples("modules").map((descriptor) =>
    defineModule(descriptor, () => {
      throw new Error("No draft has code.");
    }),
  );
  const groups = samples("groups").map(defineGroup);
  const world = {
    libraries: [...modules, ...groups],
    systems: samples("systems").map((system) =>
      systemDescriptorSchema.parse(system),
    ),
    engineFields,
  };
  const scenes = { table: scene };
  /** Runs a draft by itself, as far as that goes without its code. */
  const openDraft = (library: string) => {
    const found = world.libraries.find(
      (one) => published(one).name === `mechanaria-${library}-frontend`,
    );
    if (!found) throw new Error(`There is no draft "${library}".`);
    const none = { settings: {}, references: {} };
    const { game, choices } = gameOf(found, world, scenes, none);
    const { problems, top } = resolveGraph(game, "frontend", world, scenes);
    const roots = Object.fromEntries(
      Object.entries(choices.references).map(([name, target]) => [
        name,
        "element" in target ? target.element : undefined,
      ]),
    );
    return { problems, roots, resolved: top.children[child] };
  };

  it.each([
    ["button", { root: "spin-button" }],
    ["counter", { root: "balance-readout" }],
    ["label", { root: "balance-readout" }],
    ["reels", { root: "reel-area" }],
    [
      "hud",
      {
        "spinButton.root": "spin-button",
        "lessBet.root": "bet-minus",
        "moreBet.root": "bet-plus",
        "balance.root": "balance-readout",
        "bet.root": "bet-readout",
        "win.root": "win-readout",
      },
    ],
  ])("starts the draft %s where its parts are", (library, roots) => {
    expect(openDraft(library)).toMatchObject({ problems: [], roots });
  });

  it.each(["reel-set", "win-presentation"])(
    "finds a root for each module of the draft %s",
    (library) => {
      const { problems, resolved } = openDraft(library);
      expect(problems).toEqual([]);
      if (!resolved || !("group" in resolved)) throw new Error(library);
      for (const module of Object.values(resolved.children)) {
        expect(module).toMatchObject({
          references: { root: { scene: "table" } },
        });
      }
    },
  );
});
