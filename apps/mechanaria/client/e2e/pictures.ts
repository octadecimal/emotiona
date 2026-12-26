import type { Page } from "@playwright/test";

export type Color = readonly number[];

/** The colors of these points of the page, as it is drawn now. */
export async function colorsAt(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<Color[]> {
  const picture = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ([picture, points]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext(
        "2d",
      );
      if (!context) throw new Error("There is no 2D canvas.");
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) => [
        ...context.getImageData(x, y, 1, 1).data.slice(0, 3),
      ]);
    },
    [picture, points] as const,
  );
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How two PNG pictures differ, outside a box. */
export async function compare(
  page: Page,
  ours: Buffer,
  theirs: Buffer,
  except: Box,
) {
  return page.evaluate(
    async ([ours, theirs, except]) => {
      const read = async (picture: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${picture}`;
        await image.decode();
        const { width, height } = image;
        const context = new OffscreenCanvas(width, height).getContext("2d");
        if (!context) throw new Error("There is no 2D canvas.");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, width, height);
      };
      const [one, other] = [await read(ours), await read(theirs)];
      const { width, height } = other;
      let compared = 0;
      let different = 0;
      let largest = 0;
      for (let i = 0; i < width * height; i++) {
        const x = (i % width) - except.x;
        const y = Math.floor(i / width) - except.y;
        if (x >= 0 && x < except.width && y >= 0 && y < except.height) continue;
        compared += 1;
        let difference = 0;
        for (let at = 4 * i; at < 4 * i + 4; at++) {
          const apart = Math.abs((one.data[at] ?? 0) - (other.data[at] ?? 0));
          if (apart > difference) difference = apart;
        }
        if (difference > 0) different += 1;
        if (difference > largest) largest = difference;
      }
      return {
        sizes: [one.width, one.height, width, height],
        compared,
        different,
        largest,
      };
    },
    [ours.toString("base64"), theirs.toString("base64"), except] as const,
  );
}
