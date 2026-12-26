import { readdirSync, readFileSync } from "node:fs";
import {
  libraryGroupSchema,
  moduleDescriptorSchema,
  referenceTargetSchema,
} from "mechanaria-engine-core/contract";
import { assetManifestSchema } from "mechanaria-engine-core/systems/frontend/assets";
import { readScene } from "mechanaria-engine-frontend/scene";
import { expect, it } from "vitest";
import {
  createModel,
  moduleContext,
  withChildren,
} from "./workbench/context.ts";

const libraries = new URL("../../../../libs/mechanaria/", import.meta.url);
const game = new URL("games/pocket-lines/", libraries);
const drafts = new URL("engine/core/schemas/samples/valid/", libraries);
const json = (url: URL) => JSON.parse(readFileSync(url, "utf8")) as unknown;

const scene = readScene(json(new URL("scene/pocket-table.json", game)));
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

it.each([
  ["button", "spin-button"],
  ["counter", "balance-readout"],
  ["label", "balance-readout"],
  ["reels", "reel-area"],
])("lets the workbench start the draft %s on %s", (module, element) => {
  const descriptor = moduleDescriptorSchema.parse(
    json(new URL(`frontend/modules/${module}.json`, drafts)),
  );
  const { references } = moduleContext(
    descriptor,
    createModel([descriptor]),
    [],
    { table: scene },
  );
  expect(references["root"]).toEqual({ scene: "table", element });
});
