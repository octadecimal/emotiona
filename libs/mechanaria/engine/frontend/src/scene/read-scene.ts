import { check, mustPass } from "mechanaria-engine-core/contract";
import type { Box } from "mechanaria-engine-core/systems/frontend/stage";
import { z } from "zod";

// The parts of Scenaria's scene document that the stage draws. It was checked against
// octadecimal/scenaria at commit 8fa7efc. This reader goes away when that contract
// becomes a library of this repository.
const id = z.string().min(1);
const point = z.object({ x: z.number(), y: z.number() });
const size = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
});
const box = size.extend(point.shape);
const children = z.array(id).min(1);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const named = { id, name: z.string().min(1) };
const shown = { variantId: id, pivots: z.record(id, point).optional() };

const elementSchema = z.discriminatedUnion("kind", [
  z.object({ ...named, kind: z.literal("group"), children }),
  z.object({ ...named, kind: z.literal("reels") }),
  z.object({ ...named, kind: z.enum(["background", "frame"]), ...shown }),
  z.object({ ...named, kind: z.literal("prop"), ...shown, children }),
  z.object({ ...named, kind: z.literal("artwork") }),
  z.object({ ...named, kind: z.enum(["glow", "shadow"]), tint: color }),
]);
type ElementRecord = z.infer<typeof elementSchema>;

/** The kinds that show an image of the prop that they are in. */
const spriteKinds: readonly string[] = ["artwork", "glow", "shadow"];
const isSprite = ({ kind }: ElementRecord) => spriteKinds.includes(kind);

const placementSchema = z.object({
  position: point,
  scaleX: z.number().positive(),
  scaleY: z.number().positive(),
  rotation: z.number().describe("In radians."),
  visible: z.boolean(),
  opacity: z.number().min(0).max(1),
});
/** Where an element is at rest, from its parent. */
export type Placement = z.infer<typeof placementSchema>;

const sceneSchema = z.object({
  state: z.literal("built"),
  schemaVersion: z.literal(1),
  sceneId: id,
  revisionId: id,
  hierarchy: z.object({ roots: children, elements: z.array(elementSchema) }),
  layouts: z.object({
    landscape: z.object({
      size,
      safeArea: box,
      placements: z.record(id, placementSchema),
    }),
  }),
  grid: z.object({
    opening: box,
    columns: z.int().positive(),
    rows: z.int().positive(),
  }),
  variants: z.array(
    z.object({
      id,
      crop: z.object({ region: size, output: size }),
      pivot: point,
      effects: z.object({ glow: id, shadow: id }).optional(),
    }),
  ),
});

/** An image as an element shows it. */
export interface SceneImage {
  readonly id: string;
  /** In pixels of the image. */
  readonly width: number;
  readonly height: number;
  /** What it covers, in the element's own coordinates. */
  readonly box: Box;
  readonly tint: string;
}

export interface SceneElement {
  readonly id: string;
  readonly name: string;
  readonly kind: ElementRecord["kind"];
  readonly placement: Placement;
  readonly image?: SceneImage;
  /** Front first. */
  readonly children: readonly SceneElement[];
}

/** A scene as plain data, with every link in it followed. */
export interface Scene {
  readonly id: string;
  readonly revision: string;
  readonly size: { readonly width: number; readonly height: number };
  /** Where 0, 0 of the outermost elements is. */
  readonly origin: { readonly x: number; readonly y: number };
  /** In scene pixels. */
  readonly grid: {
    readonly opening: Box;
    readonly columns: number;
    readonly rows: number;
  };
  /** Front first. */
  readonly elements: readonly SceneElement[];
}

/** Reads a scene document. Throws with the reason when it cannot be drawn. */
export function readScene(json: unknown): Scene {
  const { hierarchy, layouts, grid, variants, ...scene } = mustPass(
    "The scene",
    check(sceneSchema, json),
  );
  const { size, safeArea, placements } = layouts.landscape;
  const records = byId("elements", hierarchy.elements);
  const images = byId("images", variants);
  const unread = new Set(records.keys());

  const imageOf = (
    element: ElementRecord,
    prop?: ElementRecord,
  ): SceneImage | undefined => {
    if (isSprite(element) && !prop) {
      throw new Error(
        `The element "${element.id}" is ${element.kind} outside a prop.`,
      );
    }
    const owner = element.kind === "prop" ? undefined : (prop ?? element);
    if (!owner || !("variantId" in owner)) return undefined;
    const variant = images.get(owner.variantId);
    const image =
      "tint" in element ? variant?.effects?.[element.kind] : variant?.id;
    if (!variant || image === undefined) {
      throw new Error(`The scene has no image for "${element.id}".`);
    }
    const pivot = own(owner.pivots ?? {}, variant.id) ?? variant.pivot;
    const { region, output } = variant.crop;
    return {
      id: image,
      width: output.width,
      height: output.height,
      box: {
        x: (-pivot.x * region.width) / output.width,
        y: (-pivot.y * region.height) / output.height,
        width: region.width,
        height: region.height,
      },
      tint: "tint" in element ? element.tint : "#ffffff",
    };
  };

  // Anything else in a prop would show the image of the prop.
  const mustHaveSprites = (id: string, inside: readonly string[]) => {
    const kinds = inside.map((child) => records.get(child)?.kind).sort();
    if (kinds.join() === spriteKinds.join()) return;
    throw new Error(
      `The prop "${id}" needs one artwork, one glow and one shadow, and nothing else.`,
    );
  };

  const read = (id: string, prop?: ElementRecord): SceneElement => {
    const record = records.get(id);
    const placement = own(placements, id);
    if (!record || !placement) {
      throw new Error(`The scene has no element or no place for "${id}".`);
    }
    if (!unread.delete(id)) {
      throw new Error(`The scene has "${id}" in two places.`);
    }
    const image = imageOf(record, prop);
    const inside = "children" in record ? record.children : [];
    if (record.kind === "prop") mustHaveSprites(id, inside);
    return {
      id,
      name: record.name,
      kind: record.kind,
      placement,
      ...(image && { image }),
      children: inside.map((child) =>
        read(child, record.kind === "prop" ? record : undefined),
      ),
    };
  };
  const elements = hierarchy.roots.map((root) => read(root));
  if (unread.size > 0) {
    throw new Error(`The scene never shows ${[...unread].join(", ")}.`);
  }
  if (hierarchy.elements.filter(({ kind }) => kind === "reels").length !== 1) {
    throw new Error("The scene needs exactly one reel area.");
  }
  return {
    id: scene.sceneId,
    revision: scene.revisionId,
    size,
    origin: { x: safeArea.x, y: safeArea.y },
    grid,
    elements,
  };
}

function byId<One extends { readonly id: string }>(
  what: string,
  all: readonly One[],
): ReadonlyMap<string, One> {
  const found = new Map<string, One>();
  for (const one of all) {
    if (found.has(one.id)) {
      throw new Error(`The scene has two ${what} with the id "${one.id}".`);
    }
    found.set(one.id, one);
  }
  return found;
}

/** Skips what every object has, such as `toString`. */
function own<Value>(
  record: Readonly<Record<string, Value>>,
  key: string,
): Value | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
