import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  expectUndoDisabled,
  isPhoneViewport,
  openDraftMenu,
  openUtilityPanel,
  redoDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

test("opts in, opens contextual stages and restores a reopened editor", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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
  await page.getByRole("button", { name: "Studio home" }).click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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
    const heading = inspector.getByRole("heading", { name: "Inspector" });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await inspector.getByRole("button", { name: "Back to panels" }).click();
    const listDialog = page.getByRole("dialog", { name: "Panels" });
    await expect(listDialog).toBeVisible();
    await listDialog.getByRole("button", { name: "Close panels" }).click();
    const panelsButton = page.getByRole("button", { name: /^Panels(?:,|$)/u });
    await expect(panelsButton).toBeFocused();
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
    page.getByText("Session-only draft", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Estimates stale", { exact: true }),
  ).toBeVisible();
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
  await expect(page.getByText("Unsaved changes", { exact: true })).toHaveCount(
    0,
  );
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
  await page.getByRole("button", { name: "Studio home" }).click();
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("session-only");
  await discard.getByRole("button", { name: "Cancel" }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Studio home" }).click();
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
});

test("a release deep link lands on the 1.x Studio", async ({ page }) => {
  const origin = `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`;
  await page.goto(`${origin}/?studio-preview=game&fixture=1`);
  // Reuse the same stored member session on the API origin.
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.goto(`${origin}/e2e/studio-shell.html?studio-preview=game`);
  // The release server falls back to the installed Studio for unknown pages.
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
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
  await page.getByRole("button", { name: "Studio home" }).click();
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
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Estimates stale", { exact: true }),
  ).toBeVisible();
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
  test(`keeps compact sticky chrome at ${viewport.width}px${viewport.longName ? " with a 40-character game name" : ""}`, async ({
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
    const chrome = page.locator(".studio-preview-chrome");
    await expect(chrome).toHaveAttribute("data-condensed", "false");
    const measure = () =>
      page.evaluate(() => {
        const box = document
          .querySelector(".studio-preview-chrome")
          ?.getBoundingClientRect();
        const hero = document
          .querySelector(".studio-preview-hero")
          ?.getBoundingClientRect();
        const buttons = [
          ...document.querySelectorAll(
            ".studio-preview-header button, .studio-preview-header select",
          ),
        ].map((button) => button.getBoundingClientRect().height);
        const stageSelector =
          innerWidth <= 640
            ? ".studio-preview-bottom-toolbar button"
            : ".studio-preview-stages button";
        const stageTops = [...document.querySelectorAll(stageSelector)].map(
          (button) => Math.round(button.getBoundingClientRect().top),
        );
        const headerBottom =
          document
            .querySelector(".studio-preview-header")
            ?.getBoundingClientRect().bottom ?? NaN;
        const navSelector =
          innerWidth <= 640
            ? ".studio-preview-bottom-toolbar"
            : ".studio-preview-stages";
        const nav = document
          .querySelector(navSelector)
          ?.getBoundingClientRect();
        const current = document
          .querySelector(`${navSelector} [aria-current]`)
          ?.getBoundingClientRect();
        const status = document.querySelector(".studio-preview-status");
        const statusPaddingBottom = status
          ? parseFloat(getComputedStyle(status).paddingBottom)
          : NaN;
        const chromeEl = document.querySelector(".studio-preview-chrome");
        const slotEl = document.querySelector(".studio-preview-chrome-slot");
        return {
          top: box?.top ?? NaN,
          height: box?.height ?? NaN,
          slotHeight: slotEl?.getBoundingClientRect().height ?? NaN,
          animating: chromeEl?.getAnimations?.({ subtree: true }).length ?? 0,
          heroOffset: (hero?.top ?? NaN) + scrollY,
          headerBottom,
          minButton: Math.min(...buttons),
          stageTops,
          currentVisible:
            !!nav &&
            !!current &&
            current.left >= nav.left - 1 &&
            current.right <= nav.right + 1,
          fits: document.documentElement.scrollWidth <= innerWidth,
          background: getComputedStyle(
            document.querySelector(".studio-preview-chrome") ?? document.body,
          ).backgroundColor,
          statusPaddingBottom,
          scrollPaddingBottom:
            document.documentElement.style.scrollPaddingBottom,
        };
      });
    // Both heights determine the scroll thresholds. The expanded header can
    // still be transitioning immediately after leaving Welcome.
    const waitForChrome = () =>
      expect
        .poll(() =>
          chrome.evaluate((el) => el.getAnimations({ subtree: true }).length),
        )
        .toBe(0);
    await waitForChrome();
    const rest = await measure();
    expect(rest.fits).toBe(true);
    expect(rest.animating).toBe(0);
    expect(Math.round(rest.height)).toBe(Math.round(rest.slotHeight));
    if (phone) {
      expect(rest.height).toBeLessThanOrEqual(64);
      expect(rest.minButton).toBeGreaterThanOrEqual(44);
      expect(rest.statusPaddingBottom).toBeGreaterThanOrEqual(64);
      expect(rest.scrollPaddingBottom).toContain("safe-area-inset-bottom");
    }

    await page.evaluate(() => scrollTo(0, 400));
    await expect(chrome).toHaveAttribute("data-condensed", "true");
    await waitForChrome();
    const condensed = await measure();
    expect(condensed.top).toBe(0);
    expect(condensed.height).toBeLessThanOrEqual(48);
    expect(new Set(condensed.stageTops).size).toBe(1);
    expect(condensed.heroOffset).toBe(rest.heroOffset);
    expect(condensed.background).toBe("rgb(14, 19, 27)");
    expect(condensed.minButton).toBeGreaterThanOrEqual(phone ? 44 : 30);
    expect(condensed.fits).toBe(true);
    expect(condensed.currentVisible).toBe(true);

    // Folded labels still name unavailable stages for assistive technology.
    await expect(
      page.getByRole("button", { name: /Unavailable/ }).first(),
    ).toBeDisabled();

    if (phone) {
      const toolbar = page.locator(".studio-preview-bottom-toolbar");
      await expect(toolbar).toHaveAttribute("data-hidden", "true");
      // Scrolling up returns the toolbar.
      await page.evaluate(() => scrollTo(0, 320));
      await expect(toolbar).toHaveAttribute("data-hidden", "false");
      // Scrolling down hides it again, and reaching page end returns it.
      await page.evaluate(() => scrollTo(0, 520));
      await expect(toolbar).toHaveAttribute("data-hidden", "true");
      await page.evaluate(() =>
        scrollTo(0, document.documentElement.scrollHeight),
      );
      await expect(toolbar).toHaveAttribute("data-hidden", "false");
      // Open modal Panels sheet, navigate into Math, Back, and Close.
      await page.getByRole("button", { name: /^Panels, 1 issue$/u }).click();
      const panelsDialog = page.getByRole("dialog", { name: "Panels" });
      await expect(panelsDialog).toBeVisible();
      await panelsDialog.getByRole("button", { name: /^Math/u }).click();
      const mathDialog = page.getByRole("dialog", { name: "Math" });
      await expect(mathDialog).toBeVisible();
      await mathDialog.getByRole("button", { name: "Back to panels" }).click();
      await expect(panelsDialog).toBeVisible();
      await panelsDialog.getByRole("button", { name: "Close panels" }).click();
      await expect(panelsDialog).toHaveCount(0);
    } else {
      // Scrolling back up inside hysteresis keeps chrome condensed with no empty band.
      const lose = Math.max(0, Math.round(rest.height - condensed.height));
      await page.evaluate((y) => scrollTo(0, y), lose + 4);
      await expect(chrome).toHaveAttribute("data-condensed", "true");
      // Expanding at `lose` leaves zero empty band below the header.
      await page.evaluate((y) => scrollTo(0, y), Math.max(0, lose - 1));
      await expect(chrome).toHaveAttribute("data-condensed", "false");
      await page.evaluate(() => scrollTo(0, 400));
      await expect(chrome).toHaveAttribute("data-condensed", "true");
    }

    await page.getByRole("button", { name: "Game", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Game", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("heading", { name: "Game configuration" }),
    ).toBeInViewport();
    await page.evaluate(() => scrollTo(0, 0));
    await expect(chrome).toHaveAttribute("data-condensed", "false");
    // The slot keeps the expanded height throughout, so the page never moves.
    for (let frame = 0; frame < 12; frame += 1) {
      expect((await measure()).heroOffset).toBe(rest.heroOffset);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
    }
    expect((await measure()).fits).toBe(true);
  });
}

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

test("toggles full-width and centered desktop layouts and persists the choice", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "From template" }).click();

  const main = page.locator('main.studio-preview[data-stage="game"]');
  const toggle = page.getByRole("button", { name: "Full-width layout" });
  const content = page.locator(".studio-preview-work");

  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(main).toHaveAttribute("data-wide", "true");

  const widePadding = await content.evaluate((el) =>
    parseFloat(getComputedStyle(el).paddingLeft),
  );
  expect(widePadding).toBeGreaterThanOrEqual(22);
  expect(widePadding).toBeLessThanOrEqual(36);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(main).not.toHaveAttribute("data-wide");

  const centeredPadding = await content.evaluate((el) =>
    parseFloat(getComputedStyle(el).paddingLeft),
  );
  // At 1600px, centered 1160px leaves ~220px padding per side.
  expect(centeredPadding).toBeGreaterThan(180);

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Full-width layout" }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(main).not.toHaveAttribute("data-wide");

  await page.setViewportSize({ width: 1100, height: 720 });
  await expect(
    page.getByRole("button", { name: "Full-width layout" }),
  ).toHaveCount(0);
});
