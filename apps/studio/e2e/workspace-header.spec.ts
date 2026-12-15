import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function fixture(page: Page, state = "game") {
  await page.route("**/workspace-header-fixture?*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      "/src/main.tsx",
      "/e2e/fixtures/workspace-header.tsx",
    );
    await route.fulfill({ response, body });
  });
  await page.goto(`/workspace-header-fixture?state=${state}`);
  await expect(
    page.getByRole("heading", { name: "Workspace fixture" }),
  ).toBeVisible();
  return page.getByRole("banner");
}

async function expectTarget(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const bounds = await control.boundingBox();
  if (!bounds) throw new Error("Expected a visible header target");
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  return bounds;
}

test.skip(
  ({ isMobile }) => isMobile,
  "Uses explicit layout viewport sizes and motion settings.",
);

test("reserves the expanded space while the opaque header sticks and condenses", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 840 });
  const header = await fixture(page);
  await expect(header).toHaveCSS("background-color", "rgb(17, 22, 32)");
  const heading = page.getByRole("heading", { name: "Workspace fixture" });
  const playback = header.getByRole("button", { name: "Playback" });
  const menu = header.getByRole("button", { name: "Account menu" });
  const slot = page.locator(".workspace-header-slot");
  const scrollTo = (offset: number) =>
    page.evaluate(
      (top) => window.scrollTo({ top, behavior: "instant" }),
      offset,
    );

  for (const { width, expanded, collapsed } of [
    { width: 1440, expanded: 68, collapsed: 48 },
    { width: 800, expanded: 112, collapsed: 92 },
    { width: 390, expanded: 96, collapsed: 88 },
    { width: 320, expanded: 96, collapsed: 88 },
  ]) {
    await page.emulateMedia({
      reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    await page.setViewportSize({ width, height: 568 });
    await playback.focus();
    await expect(header).toHaveAttribute("data-docked", String(width <= 800));
    // When docking adds a row, scroll anchoring can keep the heading in place.
    await scrollTo(0);
    await expect(header).toHaveAttribute("data-condensed", "false");
    await expect(header).toHaveCSS("height", `${expanded}px`);
    await expect(
      header.getByRole("button", { name: "Emotiona Studio home" }),
    ).toHaveCSS("transition-duration", width === 390 ? "0s" : "0.14s");

    for (const [offset, condensed] of [
      [0, false],
      [25, true],
      [10, true],
      [3, false],
    ] as const) {
      await scrollTo(offset);
      await expect(header).toHaveAttribute("data-condensed", `${condensed}`);
      const height = condensed ? collapsed : expanded;
      await expect(header).toHaveCSS("height", `${height}px`);
      await expect(slot).toHaveCSS("height", `${expanded - height}px`);
      await expect(
        page.getByRole("status", { name: "Sticky height" }),
      ).toHaveText(String(height));
      const geometry = await heading.evaluate((element) => ({
        headingTop: element.getBoundingClientRect().top + window.scrollY,
        stickyTop: document
          .querySelector(".workspace-header")
          ?.getBoundingClientRect().top,
        obstruction: document.documentElement.style.getPropertyValue(
          "--studio-sticky-height",
        ),
        scroll: window.scrollY,
      }));
      expect(geometry).toEqual({
        // The fixture heading starts directly below the header and its slot.
        headingTop: expanded,
        stickyTop: 0,
        obstruction: `${height}px`,
        scroll: offset,
      });
      await expect(playback).toBeFocused();
      await expectTarget(menu);
    }
  }
  await page.getByRole("button", { name: "Toggle header" }).click();
  await expect(header).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Sticky height" })).toHaveText(
    "0",
  );
  expect(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--studio-sticky-height"),
    ),
  ).toBe("");

  await page.evaluate(() => window.scrollTo({ top: 180, behavior: "instant" }));
  await page
    .getByRole("button", { name: "Toggle header" })
    .evaluate((element: HTMLButtonElement) => element.click());
  await expect(header).toHaveAttribute("data-condensed", "true");
});

test("reflows the same focused run controls and keyboard menu through resize and zoom", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 840 });
  const header = await fixture(page);
  const menu = header.getByRole("button", { name: "Account menu" });
  const newGame = header.getByRole("button", { name: "New game" });
  const run = header.getByRole("button", { name: "Run 1" });
  await newGame.focus();
  await page.setViewportSize({ width: 320, height: 360 });
  await expect(menu).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    header.getByRole("menuitem", { name: "New game" }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    header.getByRole("menuitem", { name: "Sign out" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(
    header.getByRole("menuitem", { name: "New game" }),
  ).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 840 });
  await expect(newGame).toBeFocused();

  await run.focus();
  await page.setViewportSize({ width: 820, height: 400 });
  await expect(header).toHaveAttribute("data-docked", "true");
  await expect(run).toBeFocused();
  // A short layout viewport plus enlarged root text exercises both types of zoom.
  await page.setViewportSize({ width: 400, height: 265 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "28px";
  });
  await expect(run).toBeFocused();
  await menu.press("Enter");
  await expect(
    header.getByRole("menuitem", { name: "New game" }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    header.getByRole("menuitem", { name: "Sign out" }),
  ).toBeInViewport();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

for (const state of ["warning", "example"] as const) {
  test(`fits the ${state} identity independently at 305 and 320 pixels`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 305, height: 568 });
    const header = await fixture(page, state);
    for (const width of [305, 320]) {
      await page.setViewportSize({ width, height: 568 });
      await expect(header).toHaveAttribute("data-compact", "true");
      const mark = await expectTarget(
        header.getByRole("button", { name: "Emotiona Studio home" }),
      );
      const identity = await expectTarget(
        header.getByRole("button", {
          name:
            state === "warning"
              ? /Game settings for An exceptionally long and completely accessible game name: Not saved/
              : "Return to game",
        }),
      );
      const help = await expectTarget(
        header.getByRole("button", { name: "Help" }),
      );
      const tour = await expectTarget(
        header.getByRole("button", { name: "Guided tour" }),
      );
      const menu = await expectTarget(
        header.getByRole("button", { name: "Account menu" }),
      );
      expect(mark.x).toBe(10);
      expect(menu.x + menu.width).toBe(width - 10);
      expect(identity.width).toBeLessThanOrEqual(width - 196);
      expect(mark.x + mark.width).toBeLessThanOrEqual(identity.x);
      expect(identity.x + identity.width).toBeLessThanOrEqual(help.x);
      expect(help.x + help.width).toBeLessThanOrEqual(tour.x);
      expect(tour.x + tour.width).toBeLessThanOrEqual(menu.x);
      if (state === "warning")
        await expect(header.getByText("Not saved")).toBeInViewport();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
    }

    for (const width of [690, 700, 710]) {
      await page.setViewportSize({ width, height: 568 });
      const modes = await header.evaluate(async (element) => {
        const seen = new Set<string | null>();
        for (let frame = 0; frame < 8; frame++) {
          await new Promise(requestAnimationFrame);
          seen.add(element.getAttribute("data-compact"));
        }
        return seen.size;
      });
      expect(modes).toBe(1);
    }
  });
}
