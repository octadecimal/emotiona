import { coveragePicture, type Clip } from "@slotbench/scene";
import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import { BufferImageSource, ImageSource, Texture } from "pixi.js";
import type { Scene, SceneElement, SceneImage } from "../../scene/index.ts";
import { identity } from "../../scene/matrix.ts";

/**
 * Decodes every image of the scenes, into a texture for each image id, plus a coverage
 * texture for any scene whose reels carry a mask. `close` lets go of them all. When one
 * image fails, those before it are closed.
 */
export async function loadTextures(scenes: readonly Scene[], assets: Assets) {
  const images = scenes.flatMap(({ elements }) => elements.flatMap(imagesIn));
  // Several images may be one file.
  const decoded = new Map<Uint8Array, Texture>();
  const reelMasks = new Map<Scene, Texture>();
  const close = () => {
    for (const texture of decoded.values()) {
      const image = texture.source.resource as ImageBitmap;
      texture.destroy(true);
      // Pixi does not close it.
      image.close();
    }
    for (const texture of reelMasks.values()) {
      texture.destroy(true);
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
    for (const scene of scenes) {
      if (scene.reelClip?.imageId === undefined || reelMasks.has(scene)) {
        continue;
      }
      reelMasks.set(scene, await decodeMask(scene.reelClip, assets));
    }
  } catch (error) {
    close();
    throw error;
  }
  return { textures, reelMasks, close };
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

async function decodeMask(clip: Clip, assets: Assets) {
  const imageId = clip.imageId;
  if (imageId === undefined) {
    throw new Error("Expected a reel mask image id.");
  }
  const bytes = assets.image(imageId);
  const bitmap = await createImageBitmap(new Blob([bytes]), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  try {
    const { width, height } = clip.size;
    if (bitmap.width !== width || bitmap.height !== height) {
      throw new Error(
        `The image "${imageId}" is ${bitmap.width} by ${bitmap.height}, not ${width} by ${height}.`,
      );
    }
    const context = new OffscreenCanvas(width, height).getContext("2d");
    if (!context) throw new Error("There is no 2D canvas.");
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    const pixels = new Uint8Array(
      data.buffer,
      data.byteOffset,
      data.byteLength,
    );
    // Keep the complete mask in its own local coordinates so moving a scene element
    // that began outside the scene bounds never loses mask pixels.
    const coverage = coveragePicture(
      { ...clip, transform: identity },
      clip.size,
      new Map([[imageId, pixels]]),
    );
    return new Texture({
      source: new BufferImageSource({
        ...clip.size,
        resource: coverage,
        format: "rgba8unorm",
        scaleMode: "nearest",
      }),
    });
  } finally {
    bitmap.close();
  }
}
