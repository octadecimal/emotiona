import { writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { testPassword } from "../test-accounts.ts";
import type { Screen, Width } from "./screens.ts";
import { fixedTime, pinDate, pinTimes } from "./times.ts";
import { pngSize } from "./verdict.ts";

export const accountNames = {
  root: "studio-root",
  member: "studio-member",
} as const;

const tallest = 8000;

/** Seeds the page's random numbers, so both versions draw the same ones. */
function seedRandom() {
  let state = 0x2545f491;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  };
  const fill = <T extends ArrayBufferView | null>(array: T): T => {
    if (array) {
      const bytes = new Uint8Array(
        array.buffer,
        array.byteOffset,
        array.byteLength,
      );
      bytes.forEach((_, index) => (bytes[index] = next() & 255));
    }
    return array;
  };
  Math.random = () => next() / 2 ** 32;
  crypto.getRandomValues = fill;
  crypto.randomUUID = () => {
    const hex = Array.from(fill(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
  };
}

/** The most any vertical scroller, or the page itself, hides below its edge. */
function hiddenHeight() {
  let most = document.documentElement.scrollHeight - window.innerHeight;
  for (const element of document.querySelectorAll("*")) {
    const style = getComputedStyle(element);
    if (
      /auto|scroll/u.test(style.overflowY) &&
      style.visibility !== "hidden" &&
      element.clientHeight > 0
    )
      most = Math.max(most, element.scrollHeight - element.clientHeight);
  }
  return most;
}

const picture = (page: Page) =>
  page.screenshot({ animations: "disabled", caret: "hide", scale: "css" });

async function loaded(page: Page) {
  await page.waitForFunction(
    () =>
      document.fonts.status === "loaded" &&
      [...document.images].every(
        (image) => image.complete && image.naturalWidth > 0,
      ),
  );
}

/** Waits until two pictures in a row are the same. */
async function still(page: Page) {
  await loaded(page);
  // Leave nothing hovered by the last click.
  const size = page.viewportSize();
  if (size) await page.mouse.move(size.width - 1, size.height - 1);
  let previous = await picture(page);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await page.waitForTimeout(250);
    const next = await picture(page);
    if (next.equals(previous)) return next;
    previous = next;
  }
  throw new Error("the screen never stopped changing");
}

/**
 * A picture of the whole screen. The window grows until nothing scrolls, so
 * that content below the edge is compared too.
 */
async function wholeScreen(page: Page, width: Width) {
  let shot = await still(page);
  const unroundedHeights = [];
  for (let grown = 0; grown < 4; grown += 1) {
    const height = page.viewportSize()?.height ?? 0;
    const hidden = await page.evaluate(hiddenHeight);
    unroundedHeights.push(height + hidden);
    if (hidden <= 1 || height >= tallest) break;
    // Phone sheets use 76dvh and 80dvh. Keep their top on a whole pixel so
    // Chromium does not reuse tab glyphs snapped to a different row.
    const step = width === 390 ? 25 : 1;
    await page.setViewportSize({
      width,
      height: Math.min(tallest, Math.ceil((height + hidden) / step) * step),
    });
    shot = await still(page);
  }
  const size = pngSize(shot);
  if (size?.width !== width || size.height !== page.viewportSize()?.height)
    throw new Error(`the picture is ${size?.width} by ${size?.height}px`);
  return { shot, clipped: await page.evaluate(hiddenHeight), unroundedHeights };
}

/** Opens one screen in its own context and saves its picture. */
export async function capture(
  browser: Browser,
  url: string,
  screen: Screen,
  width: Width,
  file: string,
): Promise<number> {
  const phone = width === 390;
  const context = await browser.newContext({
    baseURL: url,
    viewport: { width, height: phone ? 850 : 900 },
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "dark",
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  try {
    context.setDefaultTimeout(30_000);
    await context.addInitScript(seedRandom);
    const page = await context.newPage();
    await page.clock.setFixedTime(fixedTime);
    const broken: string[] = [];
    await context.route(`${url}/api/**`, async (route) => {
      try {
        const response = await route.fetch();
        const headers = pinDate(response.headers());
        await route.fulfill(
          headers["content-type"]?.includes("json")
            ? {
                response,
                headers,
                body: pinTimes(await response.text(), Date.now()),
              }
            : { response, headers },
        );
      } catch (error) {
        broken.push(`no reply for ${route.request().url()}: ${String(error)}`);
        await route.abort().catch((reason: unknown) => {
          broken.push(String(reason));
        });
      }
    });
    page.on("pageerror", (error) =>
      broken.push(`page error: ${error.message}`),
    );
    page.on("crash", () => broken.push("the page crashed"));
    // A missing script, style, font or image would look the same on both sides.
    const isFile = (address: string) =>
      address.startsWith(url) && !new URL(address).pathname.startsWith("/api/");
    page.on("response", (response) => {
      if (response.status() >= 400 && isFile(response.url()))
        broken.push(`${response.status()} for ${response.url()}`);
    });
    page.on("requestfailed", (request) => {
      if (
        isFile(request.url()) &&
        request.failure()?.errorText !== "net::ERR_ABORTED"
      )
        broken.push(`no reply for ${request.url()}`);
    });
    if (screen.as !== "nobody") {
      const reply = await page.request.post("/api/auth/login", {
        headers: { Origin: url },
        data: { username: accountNames[screen.as], password: testPassword },
      });
      if (!reply.ok()) throw new Error(`sign-in answered ${reply.status()}`);
    }
    await screen.prepare?.(page);
    await page.goto(screen.path);
    await screen.open?.(page);
    const shown = screen.shows(page);
    await expect(shown).toBeVisible({ timeout: 30_000 });
    const { shot, clipped, unroundedHeights } = await wholeScreen(page, width);
    await expect(shown).toBeVisible();
    if (broken.length) throw new Error(broken.join("; "));
    await writeFile(file, shot);
    if (phone)
      await writeFile(
        file.replace(/\.png$/u, ".height.json"),
        JSON.stringify(unroundedHeights),
      );
    if (process.env["EMOTIONA_COMPARE_HTML"] === "1") {
      const html = await page.evaluate(() => {
        const root = document.documentElement.cloneNode(true);
        if (!(root instanceof HTMLElement))
          throw new Error("Expected page HTML");
        for (const element of root.querySelectorAll("[class]")) {
          element.setAttribute(
            "class",
            [...element.classList].sort().join(" "),
          );
        }
        const ids = new Map<string, number>();
        return root.outerHTML
          .replace(/\b(?:radix-)?_[rR]_[a-z0-9]+_/gu, (id) => {
            const number = ids.get(id) ?? ids.size + 1;
            ids.set(id, number);
            return `generated-id-${number}`;
          })
          .replace(/(\/assets\/[^"\s]+)-[\w-]{8}(\.\w+)/gu, "$1-hash$2");
      });
      await writeFile(file.replace(/\.png$/u, ".html"), html);
    }
    return clipped;
  } finally {
    await context.close();
  }
}
