import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("opts in, opens contextual stages and restores a reopened editor", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Studio shell test" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Try Studio preview" }).click();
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
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  await expect(
    page.getByRole("button", { name: "Try Studio preview" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Try Studio preview" }).click();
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
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "From template" }).click();
  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("heading", { name: "Amber" })).toBeVisible();
  if (page.viewportSize()?.width === 320) {
    const heading = inspector.getByRole("heading", { name: "Inspector" });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
  }
  await inspector.getByRole("button", { name: "Close Inspector" }).click();
  const inspectorButton = page.getByRole("button", {
    name: "Inspector",
    exact: true,
  });
  await expect(inspectorButton).toBeFocused();
  await inspectorButton.click();
  await expect(inspector.getByRole("heading", { name: "Amber" })).toBeVisible();
  await page.getByRole("button", { name: "Edit award and lock" }).click();
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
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
  await expect(inspector.getByRole("heading", { name: "Amber" })).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(
    page
      .getByRole("list", { name: "Draft revisions" })
      .getByText("Edit Amber award"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.getByText("0.75× · Unlocked")).toBeVisible();
  await expect(page.getByText("Unsaved changes", { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByText("Estimates stale", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth,
  );
  expect(fits).toBe(true);
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("session-only");
  await discard.getByRole("button", { name: "Cancel" }).click();
  await expect(inspector.getByText("1.75× · Locked")).toBeVisible();
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Studio shell test" }),
  ).toBeVisible();
});

test("a release deep link stays on the default Studio before opting in", async ({
  page,
}) => {
  const origin = `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`;
  await page.goto(`${origin}/?studio-preview=game&fixture=1`);
  // Reuse the same stored member session on the API origin.
  await expect(
    page.getByRole("heading", { name: /Welcome to Emotiona Studio/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Try Studio preview" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.goto(`${origin}/e2e/studio-shell.html?studio-preview=game`);
  // The release server falls back to the installed Studio for unknown pages.
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Studio shell test" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
});

test("browser Back and Forward restore stages and keep the session draft", async ({
  page,
}) => {
  await page.goto("/e2e/studio-shell.html");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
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
    page.getByRole("button", { name: "Try Studio preview" }),
  ).toBeFocused();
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
    page
      .getByRole("complementary", { name: "Inspector" })
      .getByText("1.75× · Locked"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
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
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Create custom" }).click();
  await page
    .getByRole("button", { name: "Amber", exact: true })
    .first()
    .click();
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
  await expect(
    page
      .getByRole("complementary", { name: "Inspector" })
      .getByText("1.75× · Locked"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Inspector" })
      .getByText("0.75× · Unlocked"),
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
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "From template" }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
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
  { width: 1280, height: 720 },
  { width: 390, height: 800 },
  { width: 320, height: 640 },
]) {
  const phone = viewport.width < 640;
  test(`keeps a shrinking sticky header at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/e2e/studio-shell.html");
    await page.addStyleTag({
      // A wide font stands in for CI's fallback fonts, which overflow sooner.
      content: `.studio-preview-work::after { content: ''; height: 2400px; }
        .studio-preview * { font-family: Verdana, sans-serif !important; }`,
    });
    await page.getByRole("button", { name: "Try Studio preview" }).click();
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
        const stageTops = [
          ...document.querySelectorAll(".studio-preview-stages button"),
        ].map((button) => Math.round(button.getBoundingClientRect().top));
        const nav = document
          .querySelector(".studio-preview-stages")
          ?.getBoundingClientRect();
        const current = document
          .querySelector(".studio-preview-stages [aria-current]")
          ?.getBoundingClientRect();
        return {
          top: box?.top ?? NaN,
          height: box?.height ?? NaN,
          heroOffset: (hero?.top ?? NaN) + scrollY,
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
        };
      });
    const rest = await measure();
    await page.evaluate(() => scrollTo(0, 400));
    await expect(chrome).toHaveAttribute("data-condensed", "true");
    await expect
      .poll(async () => (await measure()).height)
      .toBeLessThanOrEqual(phone ? 90 : 80);
    const condensed = await measure();
    expect(condensed.top).toBe(0);
    expect(condensed.height).toBeLessThanOrEqual(phone ? 90 : 80);
    if (phone) expect(new Set(condensed.stageTops).size).toBe(1);
    expect(condensed.heroOffset).toBe(rest.heroOffset);
    expect(condensed.background).toMatch(/^rgb\(/u);
    expect(condensed.minButton).toBeGreaterThanOrEqual(30);
    expect(condensed.fits).toBe(true);
    expect(condensed.currentVisible).toBe(true);
    await page.evaluate(() => scrollTo(0, 10));
    await expect(chrome).toHaveAttribute("data-condensed", "true");
    // Folded labels still name unavailable stages for assistive technology.
    await expect(
      page.getByRole("button", { name: /Unavailable/ }).first(),
    ).toBeDisabled();
    await page.evaluate(() => scrollTo(0, 400));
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
