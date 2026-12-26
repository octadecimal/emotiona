import { z } from "zod";
import {
  createRunning,
  soundIdSchema,
  systemDescriptorSchema,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";

/** One entry for now. Smaller copies for a faster start come later. */
const levels = z
  .array(
    z.strictObject({
      file: z
        .string()
        .regex(
          /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/,
        )
        .describe("A path beside the manifest, as in `images/table.png`."),
    }),
  )
  .length(1)
  .describe("The same content at each level of quality, best first.");

/** Which file holds each image and each sound. Nothing is loaded that it does not list. */
export const assetManifestSchema = z
  .strictObject({
    $schema: z.string().optional(),
    images: z
      .record(z.string().min(1), z.strictObject({ levels }))
      .describe("By the image id that a scene uses."),
    sounds: z
      .record(
        soundIdSchema,
        z.strictObject({
          levels,
          seconds: z.number().positive().describe("How long it plays."),
        }),
      )
      .describe("By the id in the sound bank."),
  })
  .meta({ title: "Asset manifest" });
export type AssetManifest = z.infer<typeof assetManifestSchema>;

/** The loaded files, for the systems that show and play them. */
export interface Assets {
  /** The file's bytes. Throws when the image is not loaded. */
  image(id: string): Uint8Array<ArrayBuffer>;
  sound(id: string): Uint8Array<ArrayBuffer>;
}

export const assets: SystemContract<Assets> = {
  descriptor: systemDescriptorSchema.parse({
    name: "assets",
    about: "Loads what the scenes and the sound bank need.",
    events: {
      loaded: { about: "Every file is here, or a sound of it failed." },
      failed: {
        about: "A file could not be loaded.",
        with: { file: { type: "text" } },
      },
    },
    reads: {
      progress: {
        about: "The share of the files that is loaded, from 0 to 1.",
        gives: "number",
      },
    },
  }),
};

type Files = Readonly<Record<string, Uint8Array<ArrayBuffer>>>;

/** Assets for tests, which are all loaded from the start. */
export function createStandInAssets(files: {
  readonly images?: Files;
  readonly sounds?: Files;
}): RunningSystem<Assets> {
  const find = (files: Files | undefined, id: string) => {
    const file = files?.[id];
    if (file) return file;
    throw new Error(`"${id}" is not loaded.`);
  };
  return {
    contract: assets,
    system: {
      image: (id) => find(files.images, id),
      sound: (id) => find(files.sounds, id),
    },
    running: createRunning(assets.descriptor, () => ({
      triggers: {},
      reads: { progress: () => 1 },
    })),
  };
}
