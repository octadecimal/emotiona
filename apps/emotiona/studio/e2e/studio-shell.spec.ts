import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  clickStudioHome,
  closeDraftMenu,
  closePhonePanelSheet,
  expectStageLoaded,
  expectUndoDisabled,
  isPhoneViewport,
  openAccountMenu,
  openDraftMenu,
  openStage,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import { openTourPopover } from "./tour-steps";

test("opts in, opens contextual stages and restores a reopened editor", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Quick start" }).click();
  await expect(
    page.getByRole("heading", { name: "Targets", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Optimize.*Unavailable/ }),
  ).toBeDisabled();
  const game = page.getByRole("button", { name: "Game", exact: true });
  const targets = page.getByRole("button", { name: "Targets", exact: true });
  await game.focus();
  await page.keyboard.press("Tab");
  await expect(targets).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(game).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(game).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeFocused();
  await clickStudioHome(page);
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reopen draft" }).click();
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  await page.goto(
    "/e2e/studio-shell.html?studio-preview=export&capability=lines-export",
  );
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("studio-preview") === "game",
  );
  await expect(
    page.getByRole("button", { name: /Export.*Unavailable/u }),
  ).toBeDisabled();
  await page.evaluate(() =>
    sessionStorage.removeItem(
      "emotiona:studio-preview:lines-vector-test:stage:lines-quick",
    ),
  );
  await page.goto("/e2e/studio-shell.html?studio-preview=bogus");
  await expect(
    page.getByRole("heading", { name: "Targets", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/studio-preview=targets$/);
});

test("restores panel focus and keeps selection while undoing one grouped edit", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();
  const phone = isPhoneViewport(page);
  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();
  const inspector = utilityPanel(page, "Inspector");
  await expect(inspector.getByRole("heading", { name: "Amber" })).toBeVisible();
  if (phone) {
    const activeTab = inspector.getByRole("tab", { name: "Inspector" });
    await expect(activeTab).toBeFocused();
    await expect(activeTab).toBeInViewport({ ratio: 1 });
    await inspector.getByRole("button", { name: "Done" }).click();
    await expect(
      page.getByRole("button", { name: "Amber", exact: true }).first(),
    ).toBeFocused();
    await openUtilityPanel(page, "Inspector");
    await expect(
      inspector.getByRole("heading", { name: "Amber" }),
    ).toBeVisible();
    await closePhonePanelSheet(page);
  } else {
    await inspector.getByRole("button", { name: "Close Inspector" }).click();
    const inspectorButton = page.getByRole("button", {
      name: "Inspector",
      exact: true,
    });
    await expect(inspectorButton).toBeFocused();
    await inspectorButton.click();
    await expect(
      inspector.getByRole("heading", { name: "Amber" }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Edit award and lock" }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText("Draft · not saved", { exact: true }).first(),
  ).toBeVisible();
  if (!phone) {
    await expect(
      page.getByText("Estimates stale", { exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByRole("heading", { name: "Amber" })).toBeVisible();
  await closePhonePanelSheet(page);
  const draftMenu = await openDraftMenu(page);
  await expect(
    draftMenu
      .getByRole("list", { name: "Draft revisions" })
      .getByText("Edit Amber award"),
  ).toBeVisible();
  await closeDraftMenu(page);
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByText("0.75× · Unlocked")).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(page.getByText("Estimates stale", { exact: true })).toHaveCount(
    0,
  );
  await expectUndoDisabled(page);
  await redoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  await closePhonePanelSheet(page);
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth,
  );
  expect(fits).toBe(true);
  await clickStudioHome(page);
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("session-only");
  await discard.getByRole("button", { name: "Cancel" }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  await closePhonePanelSheet(page);
  await clickStudioHome(page);
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
});

test("a release deep link lands on the 1.x Studio", async ({ page }) => {
  const origin = `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`;
  await page.goto(`${origin}/?studio-preview=game&fixture=1`);
  // Reuse the same stored member session on the API origin.
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.goto(`${origin}/e2e/studio-shell.html?studio-preview=game`);
  // The release server falls back to the installed Studio for unknown pages.
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
});

test("browser Back and Forward restore stages and keep the session draft", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();
  await expect(page).toHaveURL(/studio-preview=game$/);
  await page.getByRole("button", { name: "Edit award and lock" }).click();
  await page.getByRole("button", { name: "Edit payout mix" }).click();
  await expect(page).toHaveURL(/studio-preview=targets$/);
  await page.goBack();
  await expect(page).toHaveURL(/studio-preview=game$/);
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/studio-shell\.html$/);
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Targets", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Inspect Amber" }).click();
  await expect(
    utilityPanel(page, "Inspector").getByText("1.75× · Locked"),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await clickStudioHome(page);
  const discard = page.getByRole("alertdialog");
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await page.goBack();
  await expect(page).toHaveURL(/studio-shell\.html$/);
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
});

test("capability rollback holds session edits when no editors remain", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "Create custom" }).click();
  const phone = isPhoneViewport(page);
  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Edit award and lock" }).click();
  await page.getByRole("button", { name: "Withdraw Game capability" }).click();
  await expect(
    page.getByRole("heading", { name: "Targets", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Game.*Unavailable/ }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Withdraw Targets capability" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Editors unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByText("Draft · not saved", { exact: true }).first(),
  ).toBeVisible();
  if (!phone) {
    await expect(
      page.getByText("Estimates stale", { exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Restore Game capability" }).click();
  await expect(
    page.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(
    utilityPanel(page, "Inspector").getByText("1.75× · Locked"),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(
    utilityPanel(page, "Inspector").getByText("0.75× · Unlocked"),
  ).toBeVisible();
});

test("the built scripts contain no shell fixture registration", async () => {
  const directory = process.env.EMOTIONA_E2E_STATIC_DIR;
  if (!directory) throw new Error("Missing release build path");
  const assets = join(directory, "assets");
  const scripts = (await readdir(assets)).filter((file) =>
    file.endsWith(".js"),
  );
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) {
    const contents = await readFile(join(assets, script), "utf8");
    expect(contents).not.toContain("lines-vector-test");
    expect(contents).not.toContain("studio-shell-fixture");
  }
});

test("replays a selected trace offline with keyboard and playback controls", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (["xhr", "fetch"].includes(request.resourceType())) {
      requests.push(request.url());
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.clock.install();
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();
  await openUtilityPanel(page, "Preview");
  const player = page.getByRole("region", { name: "Selected round" });
  const total = player.getByLabel("Round total");
  const seek = player.getByRole("slider", { name: "Round event" });
  await expect(total).toHaveText("0×");
  await seek.press("End");
  await expect(total).toHaveText("5000×");
  await seek.press("ArrowLeft");
  await expect(player.getByLabel("Award credited")).toHaveText("200×");
  await expect(player.getByLabel("Award requested")).toHaveText("700×");
  const grid = player.getByRole("table", { name: "Visible grid" });
  await expect(grid.getByRole("cell")).toHaveCount(15);
  const accepted = grid.getByRole("cell", { name: /accepted position/ });
  await expect(accepted).toHaveCount(0);
  if (page.viewportSize()?.width === 320) {
    await expect(grid).toHaveCSS("animation-name", "none");
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  await player.getByRole("listbox", { name: "Event stream" }).selectOption("8");
  await expect(total).toHaveText("4800×");
  await expect(
    grid.getByRole("cell", { name: "coral, accepted position" }),
  ).toBeVisible();
  await expect(
    grid.getByRole("cell", { name: "blue, accepted position" }),
  ).toBeVisible();
  await expect(accepted).toHaveCount(2);
  await seek.press("ArrowLeft");
  await expect(accepted).toHaveCount(0);
  await seek.press("ArrowRight");
  await expect(accepted).toHaveCount(2);
  await player.getByRole("button", { name: "Restart" }).click();
  await expect(grid).toHaveCount(0);
  await expect(accepted).toHaveCount(0);
  await seek.press("ArrowRight");
  await expect(seek).toHaveValue("1");
  await player.getByLabel("Speed").selectOption("4");
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(300);
  await expect(seek).toHaveValue("2");
  await player.getByRole("button", { name: "Pause" }).click();
  const paused = await seek.inputValue();
  await page.clock.runFor(600);
  await expect(seek).toHaveValue(paused);
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(3000);
  await expect(player.getByRole("button", { name: "Replay" })).toBeVisible();
  await expect(total).toHaveText("5000×");
  expect(requests).toEqual([]);
});

for (const viewport of [
  { width: 1280, height: 720, longName: false },
  { width: 1100, height: 720, longName: true },
  { width: 390, height: 800, longName: false },
  { width: 320, height: 640, longName: false },
]) {
  const phone = viewport.width <= 640;
  test(`keeps navigation shell geometry at ${viewport.width}px${viewport.longName ? " with a 40-character game name" : ""}`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    const longName = "Midnight Valley Extended Edition 40Chars";
    await page.goto(
      viewport.longName
        ? `/e2e/studio-shell.html?name=${encodeURIComponent(longName)}`
        : "/e2e/studio-shell.html",
    );
    await page.addStyleTag({
      // A wide font stands in for CI's fallback fonts, which overflow sooner.
      content: `.studio-preview-work::after { content: ''; height: 2400px; }
        .studio-preview * { font-family: Verdana, sans-serif !important; }`,
    });
    await page.getByRole("button", { name: "Quick start" }).click();
    const metrics = await page.evaluate(() => {
      const topBar = document
        .querySelector(".studio-shell-top, .studio-shell-ptop")
        ?.getBoundingClientRect();
      const rail = document
        .querySelector(".studio-shell-rail")
        ?.getBoundingClientRect();
      const shead = document
        .querySelector(".studio-shell-shead")
        ?.getBoundingClientRect();
      const bnav = document
        .querySelector(".studio-shell-bnav")
        ?.getBoundingClientRect();
      const bnavButtons = [
        ...document.querySelectorAll(".studio-shell-bnav button"),
      ].map((el) => el.getBoundingClientRect().height);
      const ptopButtons = [
        ...document.querySelectorAll(".studio-shell-ptop button"),
      ].map((el) => el.getBoundingClientRect().height);
      return {
        topHeight: Math.round(topBar?.height ?? NaN),
        railWidth: Math.round(rail?.width ?? NaN),
        sheadTop: Math.round(shead?.top ?? NaN),
        bnavHeight: Math.round(bnav?.height ?? NaN),
        minPhoneBtn: Math.min(...bnavButtons, ...ptopButtons),
        dockOffset: document.documentElement.style.getPropertyValue(
          "--studio-dock-offset",
        ),
        scrollPaddingBottom: document.documentElement.style.scrollPaddingBottom,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    expect(metrics.fits).toBe(true);

    // Unavailable stages remain named for assistive technology.
    await expect(
      page.getByRole("button", { name: /Unavailable/ }).first(),
    ).toBeDisabled();

    if (phone) {
      expect(metrics.topHeight).toBe(52);
      expect(metrics.bnavHeight).toBe(64);
      expect(metrics.minPhoneBtn).toBeGreaterThanOrEqual(44);
      expect(metrics.dockOffset).toContain("64px");
      expect(metrics.scrollPaddingBottom).toContain("safe-area-inset-bottom");

      const more = await openDraftMenu(page);
      await expect(more.getByRole("button", { name: /^Panels/u })).toHaveCount(
        0,
      );
      await more.getByRole("button", { name: "Inspector, 1 issue" }).click();
      await expect(
        page.getByRole("tab", { name: "Issues, 1 issue", exact: true }),
      ).toBeEnabled();
      for (const name of ["Math", "Jobs", "Issues", "Preview", "Inspector"]) {
        await expect(await openUtilityPanel(page, name)).toBeVisible();
      }
      await closePhonePanelSheet(page);
    } else {
      expect(metrics.topHeight).toBe(48);
      expect(metrics.railWidth).toBe(216);
      expect(metrics.sheadTop).toBe(48);

      // Collapse rail to 56px, verify slim width and persistence, then expand.
      await page.getByRole("button", { name: "Collapse rail" }).click();
      await expect
        .poll(() =>
          page.evaluate(() =>
            Math.round(
              document
                .querySelector(".studio-shell-rail")
                ?.getBoundingClientRect().width ?? 0,
            ),
          ),
        )
        .toBe(56);
      await page.getByRole("button", { name: "Expand rail" }).click();
      await expect
        .poll(() =>
          page.evaluate(() =>
            Math.round(
              document
                .querySelector(".studio-shell-rail")
                ?.getBoundingClientRect().width ?? 0,
            ),
          ),
        )
        .toBe(216);
    }

    await page.getByRole("button", { name: "Game", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Game", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("heading", { name: "Game configuration" }),
    ).toBeInViewport();
    const next = page.getByRole("button", { name: "Continue to Targets" });
    await expect(next).toBeInViewport({ ratio: 1 });
    if (phone) {
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await expect(next).toBeInViewport({ ratio: 1 });
      const dock = page.locator(".studio-shell-dock");
      await expect(dock).toHaveCSS("height", "64px");
      await expect(next).toHaveCSS("height", "44px");
      await expect(page.locator(".ui-toast-host")).toHaveCSS("bottom", "140px");
      expect(
        await page
          .locator(".studio-preview-content")
          .evaluate((el) => el.getBoundingClientRect().bottom),
      ).toBeLessThanOrEqual((await dock.boundingBox())!.y);
    } else {
      await expect(page.locator(".studio-shell-shead")).toContainText(
        "Continue to Targets",
      );
      await expect(page.locator(".studio-preview-panel")).toHaveCSS(
        "width",
        "320px",
      );
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("keeps header controls, connection retry and scrolled targets clear of the inspector", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 720 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  const panel = page.locator(".studio-preview-panel");
  const next = page.getByRole("button", { name: "Continue to Targets" });
  const mode = page.getByLabel("Game mode");
  const heading = page.locator(".studio-shell-shead");
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(next).toBeVisible();
  await expect(panel).toHaveCount(0);
  await page.addStyleTag({
    content:
      ".studio-preview-content::after {content:''; display:block; height: 1600px;}",
  });
  for (const width of [800, 1280, 641]) {
    await page.setViewportSize({ width, height: 720 });
    if (width !== 1280) {
      await expect(panel).toHaveCount(0);
      const trigger = page.getByRole("button", {
        name: "Inspector",
        exact: true,
      });
      if (width === 641) await trigger.press("Enter");
      else await trigger.click();
      await expect(page.getByRole("tab", { name: "Inspector" })).toBeFocused();
    }
    await expect(panel).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await next.click({ trial: true });
    await mode.click({ trial: true });
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(retry).toBeVisible();
    const target = page.getByRole("heading", { name: "Game overview" });
    await expect
      .poll(() =>
        heading.evaluate((element) => {
          const padding = parseFloat(
            getComputedStyle(document.documentElement).scrollPaddingTop,
          );
          return Math.round(padding - element.getBoundingClientRect().bottom);
        }),
      )
      .toBe(8);
    await target.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect
      .poll(() =>
        target.evaluate((element) => {
          // Read every rect in the same frame and CSS-pixel coordinate space.
          const strip = document.querySelector(".ui-connection-strip");
          const header = document.querySelector(".studio-shell-shead");
          const inspector = document.querySelector(".studio-preview-panel");
          if (!strip || !header || !inspector || !scrollY) return null;
          const stripRect = strip.getBoundingClientRect();
          const headerRect = header.getBoundingClientRect();
          return {
            headerOverlap: Math.max(0, stripRect.bottom - headerRect.top),
            panelOverlap: Math.max(
              0,
              stripRect.bottom - inspector.getBoundingClientRect().top,
            ),
            targetOverlap: Math.max(
              0,
              headerRect.bottom - element.getBoundingClientRect().top,
            ),
          };
        }),
      )
      .toEqual({ headerOverlap: 0, panelOverlap: 0, targetOverlap: 0 });
    await next.click({ trial: true });
    await mode.click({ trial: true });
    await retry.click();
    await expect(retry).toHaveCount(0);
  }
});

test("animates the mobile inspector sheet in over 0.5s and dims the workspace", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();

  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();

  const sheet = page.getByRole("dialog", { name: "Inspector" });
  const scrim = page.locator(".studio-preview-sheet-scrim");
  await expect(sheet).toBeVisible();
  await expect(scrim).toBeVisible();
  await expect(sheet).toHaveCSS("animation-name", "studio-sheet-slide-in");
  await expect(sheet).toHaveCSS("animation-duration", "0.5s");
  await expect(scrim).toHaveCSS("animation-name", "studio-sheet-scrim-in");
  await expect(scrim).toHaveCSS("animation-duration", "0.5s");
  await expect(scrim).toHaveCSS("background-color", "rgba(5, 8, 13, 0.62)");
  await expect(scrim).toHaveCSS("backdrop-filter", "blur(2px)");
  const workspace = page.locator('main.studio-preview[data-stage="game"]');
  await expect(workspace).toHaveAttribute("inert", "");

  await scrim.click({ position: { x: 20, y: 20 } });
  await expect(sheet).toHaveCount(0);
  await expect(workspace).not.toHaveAttribute("inert", "");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("animation-name", "none");
  await expect(scrim).toHaveCSS("animation-name", "none");
  await expect(scrim).toHaveCSS("background-color", "rgba(5, 8, 13, 0.62)");
});

test("toggles full-width and centered desktop layouts from Game menu and persists the choice", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();

  const main = page.locator('main.studio-preview[data-stage="game"]');
  const content = page.locator(".studio-preview-work");

  await expect(main).toHaveAttribute("data-wide", "true");
  let menu = await openDraftMenu(page);
  const toggle = menu.getByRole("button", { name: /Layout:\s*full width/u });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  const wideBox = await content.boundingBox();
  expect(wideBox).not.toBeNull();
  const wideWidth = wideBox!.width;

  await toggle.click();
  await expect(
    menu.getByRole("button", { name: /Layout:\s*centered/u }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(main).not.toHaveAttribute("data-wide");
  await closeDraftMenu(page);

  const centeredBox = await content.boundingBox();
  expect(centeredBox).not.toBeNull();
  // At 1600px, centering the workspace including its inspector narrows the work column and shifts it inward.
  expect(centeredBox!.width).toBeLessThanOrEqual(1162);
  expect(centeredBox!.width).toBeLessThan(wideWidth - 100);
  expect(centeredBox!.x).toBeGreaterThan(wideBox!.x + 60);

  await page.reload();
  await expect(main).not.toHaveAttribute("data-wide");
  menu = await openDraftMenu(page);
  await expect(
    menu.getByRole("button", { name: /Layout:\s*centered/u }),
  ).toHaveAttribute("aria-pressed", "false");
  await closeDraftMenu(page);

  await page.setViewportSize({ width: 1100, height: 720 });
  menu = await openDraftMenu(page);
  await expect(menu.getByRole("button", { name: /^Layout:/u })).toHaveCount(0);
});

test("locks Analyze and Export result-only sections without a result, keeps Parameter sweep and draft PAR sheet open, and supports keyboard navigation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();

  const phone = isPhoneViewport(page);

  // Keyboard reachability across rail / stage bar items and menus.
  const stagesNav = page.getByRole("navigation", { name: "Studio stages" });
  const gameBtn = stagesNav.getByRole("button", { name: "Game", exact: true });
  await gameBtn.focus();
  await expect(gameBtn).toBeFocused();
  if (!phone) {
    // Tabbing through expanded Game sections reaches Targets and rail controls.
    const targetsBtn = stagesNav.getByRole("button", {
      name: "Targets",
      exact: true,
    });
    await targetsBtn.focus();
    await expect(targetsBtn).toBeFocused();
    const menu = await openDraftMenu(page);
    await expect(
      menu.getByRole("button", { name: "Preferences", exact: true }),
    ).toBeVisible();
    await closeDraftMenu(page);
    const accountMenu = await openAccountMenu(page);
    await expect(
      accountMenu.getByRole("button", { name: "Sign out", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    const initialViewport = page.viewportSize();
    try {
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 320, height: 640 },
      ]) {
        await page.setViewportSize(viewport);
        const more = await openDraftMenu(page);
        const saveBtn = more.getByRole("button", {
          name: "Save draft",
          exact: true,
        });
        const yourAccount = more.getByRole("button", {
          name: "Your account",
          exact: true,
        });
        const signOut = more.getByRole("button", {
          name: "Sign out",
          exact: true,
        });
        await expect(saveBtn).toBeVisible();
        await expect(yourAccount).toBeVisible();
        await expect(signOut).toBeVisible();
        // The sheet scrolls once its rows outgrow a short screen.
        await signOut.scrollIntoViewIfNeeded();

        const saveBox = await saveBtn.boundingBox();
        const accountBox = await yourAccount.boundingBox();
        const signOutBox = await signOut.boundingBox();
        expect(saveBox).not.toBeNull();
        expect(accountBox).not.toBeNull();
        expect(signOutBox).not.toBeNull();
        expect(saveBox!.height).toBeGreaterThanOrEqual(44);
        expect(saveBox!.y).toBeGreaterThanOrEqual(0);
        expect(accountBox!.y + accountBox!.height).toBeLessThanOrEqual(
          viewport.height,
        );
        expect(signOutBox!.y + signOutBox!.height).toBeLessThanOrEqual(
          viewport.height,
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await closeDraftMenu(page);
      }
    } finally {
      if (initialViewport) await page.setViewportSize(initialViewport);
    }
  }

  // Without a result, Analyze opens on Parameter sweep and locked sections announce their reason.
  await openStage(page, "Analyze");
  await expect(
    page.getByRole("heading", { name: "Parameter sweep", level: 1 }),
  ).toBeVisible();
  const analyzeNav = page.getByRole("navigation", { name: "Analysis views" });
  const lockedOverview = analyzeNav.getByRole("button", {
    name: "Overview",
    exact: true,
  });
  await expect(lockedOverview).toHaveAttribute("aria-disabled", "true");
  await expect(lockedOverview).toHaveAccessibleDescription(
    /Generate or select a result first/u,
  );
  if (!isPhoneViewport(page)) {
    // Expanded rail tooltips render outside the scrolling rail with zero horizontal scroll.
    await lockedOverview.hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toHaveText("Generate or select a result first");
    const tipBox = await tip.boundingBox();
    expect(tipBox).not.toBeNull();
    expect(tipBox!.x + tipBox!.width).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
    expect(
      await page
        .locator(".studio-shell-rail")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    await lockedOverview.blur();
  }
  await expect(
    analyzeNav.getByRole("button", { name: "Parameter sweep", exact: true }),
  ).toBeEnabled();

  // Without a result, Export opens on Readiness and draft PAR sheet opens normally; Package & Round replay are locked.
  await openStage(page, "Export");
  await expect(
    page.getByRole("heading", { name: "Readiness", level: 1 }),
  ).toBeVisible();
  const exportNav = page.getByRole("navigation", { name: "Export views" });
  const lockedPackage = exportNav.getByRole("button", {
    name: "Package",
    exact: true,
  });
  await expect(lockedPackage).toHaveAttribute("aria-disabled", "true");
  await expect(lockedPackage).toHaveAccessibleDescription(
    /Generate or select a result first/u,
  );
  await exportNav
    .getByRole("button", { name: "PAR sheet", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "PAR sheet", level: 1 }),
  ).toBeVisible();
});

test("says what each stage mark means in the rail and the phone bar", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();
  const stages = page.getByRole("navigation", { name: "Studio stages" });
  const stage = (name: string) =>
    stages.getByRole("button", { name, exact: true });
  await expect(stage("Targets")).toHaveAccessibleDescription("");
  await expect(stage("Optimize")).toHaveAccessibleDescription("Optional");
  await openStage(page, "Generate");
  const game = "Done: the game is valid";
  const optimize = "Optional: no candidate applied in this session";
  await expect(stage("Game")).toHaveAccessibleDescription(game);
  await expect(stage("Optimize")).toHaveAccessibleDescription(optimize);
  await expect(stage("Generate")).toHaveAccessibleDescription("");
  await expect(stage("Analyze")).toHaveAccessibleDescription(
    "Generate or select a result first",
  );

  if (isPhoneViewport(page)) {
    // The badge sits at the icon's upper right, clear of the label.
    for (const [name, kind] of [
      ["Game", "done"],
      ["Optimize", "dash"],
    ] as const) {
      const badge = await stage(name)
        .locator(`.studio-shell-bnav-mark.is-${kind}`)
        .boundingBox();
      const label = await stage(name)
        .locator(".studio-shell-bnav-label")
        .boundingBox();
      expect(badge).toMatchObject({ width: 14, height: 14 });
      expect(badge!.y + badge!.height).toBeLessThanOrEqual(label!.y);
    }
    await expect(
      stage("Generate").locator(".studio-shell-bnav-mark"),
    ).toHaveCount(0);
    await expect(stage("Optimize")).toHaveText("Optimize");
    return;
  }

  await expect(stage("Optimize")).toContainText("optional");
  const tip = page.getByRole("tooltip");
  await stage("Targets").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(stage("Game")).toBeFocused();
  await expect(tip).toHaveText(game);
  await page.getByRole("button", { name: "Collapse rail" }).click();
  await expect(stage("Optimize")).not.toContainText("optional");
  await expect(stage("Optimize")).toHaveAccessibleDescription(optimize);
  await stage("Targets").focus();
  await page.keyboard.press("Tab");
  await expect(stage("Optimize")).toBeFocused();
  await expect(tip).toHaveText(`Optimize${optimize}G3`);
});

test("waits for a stored generation run to settle on a slow connection before locking Analyze or Export", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();

  // Seed a stored run selection for the signed-in owner and delay /api/generation/jobs/* verification.
  await saveDraft(page);
  const savedUrl = new URL(page.url());
  const savedDraftId = savedUrl.searchParams.get("studio-draft");
  expect(savedDraftId).toBeTruthy();

  let releaseVerify!: () => void;
  const verifyGate = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  await page.route("**/api/generation/history", async (route) => {
    await verifyGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        runs: [],
        measuredBytes: 0,
        reservedBytes: 0,
        ownerQuotaBytes: 1,
        installationQuotaBytes: 1,
        retentionSeconds: 86400,
      }),
    });
  });

  // Direct link to Analyze on a slow connection does NOT show locked state while run selection is settling.
  await page.goto(`/?studio-draft=${savedDraftId}&studio-preview=analyze`);
  await expectStageLoaded(page);
  const analyzeNav = page.getByRole("navigation", { name: "Analysis views" });
  const overviewBtn = analyzeNav.getByRole("button", {
    name: "Overview",
    exact: true,
  });
  await expect(overviewBtn).not.toHaveAttribute("aria-disabled", "true");

  // Once verification finishes with no matching run, it settles to locked and redirects cleanly to Parameter sweep.
  releaseVerify();
  await expect(
    page.getByRole("heading", { name: "Parameter sweep", level: 1 }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(overviewBtn).toHaveAttribute("aria-disabled", "true");
});

test("Preview yields to Inspector only on an actual desktop stage transition", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Start 5×3 Lines", exact: true })
    .click();
  const stages = page.getByRole("navigation", { name: "Studio stages" });
  const utility = page.getByRole("tablist", { name: "Utility panels" });
  const preview = utility.getByRole("tab", { name: "Preview", exact: true });
  const inspector = utility.getByRole("tab", {
    name: "Inspector",
    exact: true,
  });
  await preview.click();
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await expect(preview).toHaveAttribute("aria-selected", "true");
  await stages.getByRole("button", { name: "Targets", exact: true }).click();
  await expect(inspector).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await preview.click();
  await page.goBack();
  await expect(inspector).toHaveAttribute("aria-selected", "true");
  await preview.click();
  await page.goForward();
  await expect(inspector).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("complementary")
    .getByRole("button", { name: /^Close /u })
    .click();
  await stages.getByRole("button", { name: "Game", exact: true }).click();
  await expect(utility).toBeHidden();
});

for (const width of [1440, 390])
  test(`browser Back and Forward restore sections and guard an unapplied edit at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const title = (name: string) =>
      page.getByRole("heading", { level: 1, name, exact: true });
    const section = (name: string) =>
      page
        .getByRole("group", { name: "Game views" })
        .getByRole("button", { name, exact: true })
        .click();
    await page.goto("/");
    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await expect(title("Overview")).toBeVisible();
    await section("Reels");
    await expect(page).toHaveURL(/studio-preview=game&studio-section=reels$/u);
    await section("Win rules");
    await expect(page).toHaveURL(/studio-section=win-rules$/u);
    await openStage(page, "Targets");
    await expect(page).toHaveURL(/studio-preview=targets$/u);

    await page.goBack();
    await expect(title("Win rules")).toBeFocused();
    await page.goBack();
    await expect(title("Reels")).toBeFocused();
    await page.goForward();
    await expect(title("Win rules")).toBeFocused();
    await expect(page).toHaveURL(/studio-section=win-rules$/u);

    const resolution = page.getByRole("combobox", {
      name: "Award resolution",
    });
    await resolution.selectOption("highest");
    const stay = page.getByText(
      "Apply or discard the unapplied win rule edit first.",
    );
    await page.goBack();
    await expect(stay).toBeVisible();
    await expect(page).toHaveURL(/studio-section=win-rules$/u);
    await expect(title("Win rules")).toBeVisible();

    // The edit allows another stage, and Forward still leads there.
    await page.goForward();
    await expect(title("Payout mix")).toBeFocused();
    await page.goBack();
    await expect(title("Win rules")).toBeFocused();

    await page.evaluate(() => {
      window.history.back();
      setTimeout(() => window.history.back(), 10);
    });
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/studio-section=win-rules$/u);
    await expect(title("Win rules")).toBeVisible();
    await expect(resolution).toHaveValue("highest");

    await page
      .getByRole("button", { name: "Discard rule edits" })
      .first()
      .click();
    await page.goBack();
    await expect(title("Reels")).toBeVisible();
    await page.reload();
    await expect(title("Reels")).toBeVisible();
    await expect(page).toHaveURL(/studio-section=reels$/u);
  });

test("a locked section’s entry is replaced, so Back passes it", async ({
  page,
}) => {
  const title = (name: string) =>
    page.getByRole("heading", { level: 1, name, exact: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(title("Overview")).toBeVisible();
  await saveDraft(page);
  await openStage(page, "Targets");
  const link = new URL(page.url());
  link.searchParams.set("studio-preview", "analyze");
  link.searchParams.set("studio-section", "sessions");
  // An entry another visit left, whose result is gone.
  await page.evaluate((url) => {
    window.history.pushState(null, "", url);
    window.history.pushState(null, "", window.location.href);
  }, link.href);
  await page.goBack();
  await expect(title("Parameter sweep")).toBeVisible();
  await expect(page).toHaveURL(/studio-section=parameter-sweep/u);
  await expect(page.locator(".studio-shell-locked-notice")).toContainText(
    "Generate or select a result first",
  );
  await page.goBack();
  await expect(title("Payout mix")).toBeVisible();
  await page.goBack();
  await expect(title("Overview")).toBeVisible();
});

/** The Tour popover's box, with the action buttons it covers. */
async function tourCoverage(page: Page) {
  return page.evaluate(() => {
    const popover = document.querySelector(".studio-help-popover");
    if (!popover) throw new Error("The Tour popover is not open");
    const box = popover.getBoundingClientRect();
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>(
        ".studio-shell-actions button, .studio-pending-rule-actions button, .studio-preview-notice button",
      ),
    ].filter((button) => {
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight;
    });
    // The popover may cover a button that another layer already hides.
    const shown = buttons.filter((button) => {
      const rect = button.getBoundingClientRect();
      return [0.02, 0.5, 0.98].some((across) =>
        [0.1, 0.5, 0.9].some((down) => {
          const hit = document
            .elementsFromPoint(
              rect.left + rect.width * across,
              rect.top + rect.height * down,
            )
            .find((element) => !popover.contains(element));
          return !!hit && (button.contains(hit) || hit.contains(button));
        }),
      );
    });
    return {
      x: Math.round(box.x),
      y: Math.round(box.y),
      gap: Math.round(innerWidth - box.right),
      inside: box.left >= 0 && box.top >= 0 && box.bottom <= innerHeight,
      height: box.height,
      seen: buttons.map((button) => button.textContent?.trim()),
      covered: shown
        .filter((button) => {
          const rect = button.getBoundingClientRect();
          return (
            rect.right > box.left &&
            rect.left < box.right &&
            rect.bottom > box.top &&
            rect.top < box.bottom
          );
        })
        .map((button) => button.textContent?.trim()),
    };
  });
}

async function expectTourClear(page: Page, state: string) {
  const coverage = await tourCoverage(page);
  expect(coverage.covered, state).toEqual([]);
  expect(coverage.inside, state).toBe(true);
  expect(coverage.gap, state).toBeGreaterThanOrEqual(12);
  expect(coverage.height, state).toBeGreaterThan(150);
  return coverage;
}

const tourViewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 900, height: 800 },
];

async function checkTourPopover(
  page: Page,
  state: string,
  expected: string | RegExp,
) {
  for (const layout of ["full width", "centered"]) {
    await page.setViewportSize({ width: 1600, height: 900 });
    const menu = await openDraftMenu(page);
    const toggle = menu.getByRole("button", { name: /^Layout:/u });
    if (!(await toggle.textContent())?.toLowerCase().includes(layout))
      await toggle.click();
    await closeDraftMenu(page);
    for (const viewport of tourViewports) {
      await page.setViewportSize(viewport);
      for (const inspector of ["open", "closed"]) {
        const close = page.getByRole("button", { name: "Close Inspector" });
        const trigger = page.locator("[data-inspector-trigger]");
        if (inspector === "open" && !(await close.isVisible())) {
          if ((await trigger.isVisible()) && (await trigger.isEnabled()))
            await trigger.click();
        } else if (inspector === "closed" && (await close.isVisible())) {
          if (await close.isEnabled()) await close.click();
        }
        const label = `${state}, ${viewport.width}px, ${layout}, inspector ${inspector}`;
        await page.getByRole("button", { name: "Tour", exact: true }).click();
        const closed = await expectTourClear(page, label);
        expect(closed.seen.join("|"), label).toMatch(expected);
        await page.getByRole("button", { name: "All tours" }).click();
        const open = await expectTourClear(page, `${label}, All tours`);
        expect([open.x, open.y], label).toEqual([closed.x, closed.y]);
        await page.keyboard.press("Escape");
        await expect(page.locator(".studio-help-popover")).toHaveCount(0);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

/**
 * The phone's Tour sheet, opened from More: on screen, at most 85% of it, with
 * 44px controls, and still so when All tours opens.
 */
async function expectTourSheetFits(page: Page, state: string) {
  const sheet = await openTourPopover(page);
  const measure = () =>
    sheet.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        inside:
          box.left >= 0 &&
          box.right <= innerWidth &&
          box.top >= 0 &&
          Math.round(box.bottom) <= innerHeight,
        bottom: Math.round(innerHeight - box.bottom),
        share: box.height / innerHeight,
        short: [...element.querySelectorAll("button")]
          .filter((button) => {
            const { height } = button.getBoundingClientRect();
            return height > 0 && Math.round(height) < 44;
          })
          .map((button) => button.textContent?.trim()),
      };
    });
  for (const step of [state, `${state}, All tours`]) {
    if (step !== state)
      await sheet.getByRole("button", { name: "All tours" }).click();
    // The sheet slides up as it opens.
    await expect
      .poll(async () => (await measure()).inside, { message: step })
      .toBe(true);
    const sized = await measure();
    expect(sized.bottom, step).toBe(0);
    expect(sized.share, step).toBeLessThanOrEqual(0.851);
    expect(sized.short, step).toEqual([]);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
}

test("keeps Tour on screen and off the page's action buttons", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(240_000);
  if (isMobile) {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Start Orchard Free Spins" })
      .click();
    for (const viewport of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      for (const section of ["Symbols", "Theme"]) {
        await page.getByRole("button", { name: section, exact: true }).click();
        await expectTourSheetFits(page, `${section}, ${viewport.width}px`);
      }
    }
    return;
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await checkTourPopover(page, "Continue", /Continue to Targets/u);

  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page.getByRole("button", { name: /^Cherry, 5 matches/u }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("4");
  await checkTourPopover(page, "Unapplied award", /Apply & lock/u);

  // Scroll the edit's row away, open All tours and resize.
  await page.addStyleTag({
    content:
      ".studio-preview-content::after {content:''; display:block; height: 1600px;}",
  });
  await page.evaluate(() => window.scrollTo(0, 600));
  const tour = page.getByRole("button", { name: "Tour", exact: true });
  await tour.click();
  const scrolled = await expectTourClear(page, "scrolled");
  await page.getByRole("button", { name: "All tours" }).click();
  const all = await expectTourClear(page, "scrolled, All tours");
  expect([all.x, all.y]).toEqual([scrolled.x, scrolled.y]);
  for (const viewport of [...tourViewports].reverse()) {
    await page.setViewportSize(viewport);
    await expect
      .poll(async () => (await tourCoverage(page)).gap)
      .toBeGreaterThanOrEqual(12);
    await expectTourClear(page, `scrolled, resized to ${viewport.width}`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await tourCoverage(page)).covered).toEqual([]);
  await page.keyboard.press("Escape");

  await openStage(page, "Targets");
  await checkTourPopover(page, "Award seen from Targets", /Apply & lock/u);
  await page
    .getByRole("group", { name: "Pending paytable award actions" })
    .getByRole("button", { name: "Discard" })
    .click();

  await page.getByRole("button", { name: /^2×/u }).click();
  await openUtilityPanel(page, "Inspector");
  await page
    .getByRole("complementary", { name: "Inspector" })
    .getByLabel("Chance (% of paid rounds)")
    .fill("abc");
  await checkTourPopover(page, "Invalid Targets mix", /Discard/u);
  await page
    .getByRole("group", { name: "Pending target mix actions" })
    .getByRole("button", { name: "Discard" })
    .click();

  await openStage(page, "Generate");
  await openUtilityPanel(page, "Inspector");
  await page.getByText("Exhaustive", { exact: true }).click();
  await page.getByRole("button", { name: "Start search" }).first().click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  // Holding the later replies keeps the search on screen as running.
  await page.route("**/api/generation/jobs/**", () => undefined);
  await checkTourPopover(page, "Running search", /Pause/u);
});

/** "Ctrl K" shows only inside Jump to, which stays clear of Undo. */
async function expectJumpToHoldsItsKey(page: Page, state: string) {
  const boxes = await page.evaluate(() => {
    const bar = document.querySelector(".studio-shell-top")!;
    const jump = bar.querySelector(".studio-jump-trigger")!;
    const key = jump.querySelector("kbd")!;
    const undo = [...bar.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Undo",
    )!;
    const box = jump.getBoundingClientRect();
    const keyBox = key.getBoundingClientRect();
    return {
      spills:
        keyBox.width > 0 &&
        (keyBox.left < box.left || keyBox.right > box.right),
      overUndo: box.right > undo.getBoundingClientRect().left,
    };
  });
  expect(boxes, state).toEqual({ spills: false, overUndo: false });
}

test("fits the Tour button in both top bars with a long game name", async ({
  page,
  isMobile,
}) => {
  const fits = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const tour = page.getByRole("button", { name: "Tour", exact: true });
  if (!isMobile) await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto("/");
  await page.getByRole("button", { name: "New game", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New game" });
  await chooser
    .getByRole("textbox")
    .fill("Midnight Valley Extended Edition 40Chars");
  await chooser.getByRole("button", { name: /^Create/u }).click();

  if (isMobile) {
    // The phone keeps Tour in More, and in the bar only on account pages.
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 720 });
      expect(await fits(), `game bar at ${width}px`).toBe(true);
      await expectTourSheetFits(page, `long name, ${width}px`);
    }
    const menu = await openDraftMenu(page);
    await menu.getByRole("button", { name: "Your account" }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(tour).toBeInViewport({ ratio: 1 });
      const box = await tour.boundingBox();
      expect([box?.width, box?.height]).toEqual([44, 44]);
      expect(await fits(), `account bar at ${width}px`).toBe(true);
    }
    return;
  }

  await expect(tour).toBeVisible();

  for (const width of [1100, 1099, 641]) {
    await page.setViewportSize({ width, height: 720 });
    // With the inspector closed here, the bar already has no room for its
    // reopen button, whatever Tour does.
    const reopen = page.getByRole("button", {
      name: "Inspector",
      exact: true,
    });
    if (width === 641) await reopen.click();
    await expect(tour).toBeInViewport({ ratio: 1 });
    await expect(tour.locator("span")).toBeVisible({ visible: width >= 1100 });
    expect(await fits(), `top bar at ${width}px`).toBe(true);
  }

  // At 900px a closed Inspector adds its reopen button to the bar.
  await page.setViewportSize({ width: 900, height: 720 });
  const close = page.getByRole("button", { name: "Close Inspector" });
  if (await close.isVisible()) await close.click();
  await expect(
    page.getByRole("button", { name: "Inspector", exact: true }),
  ).toBeVisible();
  await expectJumpToHoldsItsKey(page, "900px, inspector closed");

  // An unapplied edit adds its chip.
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page
    .getByRole("button", { name: /5 matches/u })
    .first()
    .click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("4");
  await expect(page.getByText("Unapplied changes").first()).toBeVisible();
  for (const width of [1100, 1001, 900]) {
    await page.setViewportSize({ width, height: 720 });
    await expectJumpToHoldsItsKey(page, `${width}px`);
    const size = await tour.boundingBox();
    expect(size?.width, `Tour at ${width}px`).toBeGreaterThanOrEqual(32);
    if (width < 1100) expect(size?.width, `Tour at ${width}px`).toBe(32);
  }
});

test("gives phone section pills a 44px tap target at their 36px size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview", exact: true }),
  ).toBeVisible();
  const pills = page.locator(".studio-shell-strip-pill");
  // The first pill, and one with a neighbour on each side.
  for (const index of [0, 2]) {
    const reach = await pills.nth(index).evaluate((pill) => {
      pill.scrollIntoView({ block: "nearest", inline: "center" });
      const box = pill.getBoundingClientRect();
      const strip = pill.parentElement!.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const middle = box.top + box.height / 2;
      const at = (px: number, py: number) =>
        document
          .elementFromPoint(px, py)
          ?.closest(".studio-shell-strip-pill") ?? null;
      const before = pill.previousElementSibling;
      const after = pill.nextElementSibling;
      const left = before?.matches("button") ? before : null;
      return {
        height: box.height,
        // Just inside each edge of a 44px target, and just outside it.
        above: at(x, middle - 21.5) === pill,
        below: at(x, middle + 21.5) === pill,
        tooFar: at(x, middle - 23.5) === pill || at(x, middle + 23.5) === pill,
        // Inside the strip, it can't cover a control above or below.
        inStrip: middle - 22 >= strip.top && middle + 22 <= strip.bottom,
        // Each neighbour keeps its own edge, and the gap stays free.
        left:
          !left ||
          (at(left.getBoundingClientRect().right - 1, middle) === left &&
            at(box.left - 1, middle) !== pill),
        right:
          !!after &&
          at(after.getBoundingClientRect().left + 1, middle) === after &&
          at(box.right + 1, middle) !== pill,
        hasLeft: !!left,
      };
    });
    expect(reach).toEqual({
      height: 36,
      above: true,
      below: true,
      tooFar: false,
      inStrip: true,
      left: true,
      right: true,
      hasLeft: index > 0,
    });
  }
});
