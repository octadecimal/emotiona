import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "@playwright/test";
import { pictureFile, shotName } from "./verdict.ts";
import type { Result, Side } from "./verdict.ts";

/**
 * For each screen that differs, one picture with the base, the head and their
 * difference side by side. `report.html` lists them.
 */
export async function writeReport(
  browser: Browser,
  folder: string,
  results: readonly Result[],
) {
  const rows: string[] = [];
  for (const result of results) {
    if (result.outcome !== "different") continue;
    const source = async (side: Side) =>
      `data:image/png;base64,${(await readFile(join(folder, pictureFile(side, result)))).toString("base64")}`;
    const [base, head] = [await source("base"), await source("head")];
    const name = shotName(result);
    const page = await browser.newPage({
      viewport: { width: result.width * 3 + 32, height: 900 },
    });
    try {
      // Equal pixels turn black in the third panel; the rest is brightened.
      await page.setContent(
        `<body style="margin:0;background:#888;font:16px sans-serif;display:flex;gap:16px;align-items:flex-start">` +
          `<figure style="margin:0"><figcaption>base</figcaption><img src="${base}"></figure>` +
          `<figure style="margin:0"><figcaption>head</figcaption><img src="${head}"></figure>` +
          `<figure style="margin:0"><figcaption>difference</figcaption><div style="filter:brightness(8);background:#000"><div style="display:grid;isolation:isolate"><img style="grid-area:1/1" src="${base}"><img style="grid-area:1/1;mix-blend-mode:difference" src="${head}"></div></div></figure>`,
      );
      await page.screenshot({
        path: join(folder, `${name}.png`),
        fullPage: true,
      });
    } finally {
      await page.close();
    }
    rows.push(`<h2>${name}</h2><img src="${name}.png" style="max-width:100%">`);
  }
  await writeFile(
    join(folder, "report.html"),
    `<!doctype html><meta charset="utf-8"><title>Screen comparison</title><body>${rows.join("") || "<p>No screen differs.</p>"}`,
  );
}
