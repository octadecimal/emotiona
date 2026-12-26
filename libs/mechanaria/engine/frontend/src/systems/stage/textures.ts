import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import { ImageSource, Texture } from "pixi.js";
import type { Scene, SceneElement, SceneImage } from "../../scene/index.ts";

/** Decodes every image of the scenes. Gives the texture for an image. */
export async function loadTextures(scenes: readonly Scene[], assets: Assets) {
  const images = scenes.flatMap(({ elements }) => elements.flatMap(imagesIn));
  // Several images may be one file.
  const decoded = new Map<Uint8Array, Promise<Texture>>();
  const textures = new Map<string, Texture>();
  for (const { id, width, height } of images) {
    const bytes = assets.image(id);
    const decoding = decoded.get(bytes) ?? decode(bytes);
    decoded.set(bytes, decoding);
    const texture = await decoding;
    if (texture.width !== width || texture.height !== height) {
      throw new Error(
        `The image "${id}" is ${texture.width} by ${texture.height}, not ${width} by ${height}.`,
      );
    }
    textures.set(id, texture);
  }
  return textures;
}

function imagesIn({ image, children }: SceneElement): SceneImage[] {
  return [...(image ? [image] : []), ...children.flatMap(imagesIn)];
}

async function decode(bytes: Uint8Array<ArrayBuffer>) {
  const resource = await createImageBitmap(new Blob([bytes]), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  return new Texture({
    source: new ImageSource({
      resource,
      alphaMode: "premultiply-alpha-on-upload",
      // For a window that is much smaller than the scene.
      autoGenerateMipmaps: true,
    }),
  });
}
