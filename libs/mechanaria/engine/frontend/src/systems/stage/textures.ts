import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import { ImageSource, Texture } from "pixi.js";
import type { Scene, SceneElement, SceneImage } from "../../scene/index.ts";

/**
 * Decodes every image of the scenes, into a texture for each image id. `close` lets go of
 * them all. When one image fails, those before it are closed.
 */
export async function loadTextures(scenes: readonly Scene[], assets: Assets) {
  const images = scenes.flatMap(({ elements }) => elements.flatMap(imagesIn));
  // Several images may be one file.
  const decoded = new Map<Uint8Array, Texture>();
  const close = () => {
    for (const texture of decoded.values()) {
      const image = texture.source.resource as ImageBitmap;
      texture.destroy(true);
      // Pixi does not close it.
      image.close();
    }
  };
  const textures = new Map<string, Texture>();
  try {
    for (const { id, width, height } of images) {
      const bytes = assets.image(id);
      const texture = decoded.get(bytes) ?? (await decode(bytes));
      decoded.set(bytes, texture);
      if (texture.width !== width || texture.height !== height) {
        throw new Error(
          `The image "${id}" is ${texture.width} by ${texture.height}, not ${width} by ${height}.`,
        );
      }
      textures.set(id, texture);
    }
  } catch (error) {
    close();
    throw error;
  }
  return { textures, close };
}

function imagesIn({ image, children }: SceneElement): SceneImage[] {
  return [...(image ? [image] : []), ...children.flatMap(imagesIn)];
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
