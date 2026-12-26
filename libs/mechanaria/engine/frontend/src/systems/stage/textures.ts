import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import { ImageSource, Texture } from "pixi.js";
import type { Scene, SceneElement, SceneImage } from "../../scene/index.ts";

/** Decodes every image of the scenes. Gives the texture of each image, by its id. */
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

/** Lets go of textures from `loadTextures`, and of the images in them. */
export function closeTextures(textures: ReadonlyMap<string, Texture>) {
  // Several images may have one texture.
  for (const texture of new Set(textures.values())) {
    const image = texture.source.resource as ImageBitmap;
    texture.destroy(true);
    // Pixi does not close it.
    image.close();
  }
}

async function decode(bytes: Uint8Array<ArrayBuffer>) {
  const resource = await createImageBitmap(new Blob([bytes]), {
    premultiplyAlpha: "premultiply",
    colorSpaceConversion: "none",
  });
  return new Texture({
    source: new ImageSource({
      resource,
      alphaMode: "premultiplied-alpha",
      // For a window that is much smaller than the scene.
      autoGenerateMipmaps: true,
    }),
  });
}
