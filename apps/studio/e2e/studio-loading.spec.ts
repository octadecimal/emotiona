import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  launchTourFromTour,
  launchWelcomeLiveTour,
  openTourPopover,
  welcomeLiveTourButton,
} from "./tour-steps";
import {
  clickStudioHome,
  closePhonePanelSheet,
  expandManageGame,
  gameMenuTrigger,
  expectStageLoaded,
  isPhoneViewport,
  openAccountMenu,
  openDraftMenu,
  openPersonalLibrary,
  openSavedHistory,
  openShareDialog,
  openStage,
  playtestTrigger,
  saveDraft,
  undoDraft,
} from "./studio-panels";
import { openTargetShape, openTargetTool } from "./targets-controls";

// Vite's development server has no production chunks, so these tests use the
// built files that the API serves.
const staticDir = process.env.EMOTIONA_E2E_STATIC_DIR ?? "";
const apiPort = Number(process.env.EMOTIONA_E2E_API_PORT ?? 44178);
test.use({
  baseURL: `http://127.0.0.1:${apiPort}`,
  reducedMotion: "reduce",
});

const failure =
  "This part of Studio couldn't load. Save your game, then reload.";
const stageChunks = {
  Optimize: "src/optimize/fit-view.tsx",
  Generate: "src/generation/generate.tsx",
  Analyze: "src/analysis/analyze.tsx",
  Export: "src/export/export.tsx",
  Playtest: "src/playtest/playtest-view.tsx",
} as const;
type LazyStage = keyof typeof stageChunks;
const stageContent: Readonly<Record<LazyStage, string>> = {
  Optimize: "[data-tour='optimize-card']",
  Generate: ".generation-workspace",
  Analyze: ".analysis-layout",
  Export: "[data-tour='export-tab-readiness']",
  Playtest: "[data-tour='playtest-cabinet']",
};

interface Chunk {
  readonly file: string;
  readonly css?: readonly string[];
  readonly imports?: readonly string[];
  readonly isDynamicEntry?: boolean;
}

const readManifest = () =>
  JSON.parse(
    readFileSync(join(staticDir, ".vite", "manifest.json"), "utf8"),
  ) as Readonly<Record<string, Chunk>>;

function chunkUrl(source: string): string {
  const chunk = readManifest()[source];
  if (!chunk?.isDynamicEntry)
    throw new Error(`${source} does not load on demand.`);
  return `**/${chunk.file}`;
}

/** Answers as the server does when a deploy has removed the chunk. */
async function removeChunk(page: Page, source: string) {
  const url = chunkUrl(source);
  await page.route(url, (route) => route.fulfill({ status: 404 }));
  return () => page.unroute(url);
}

/** Holds a chunk until the test releases it. */
async function holdChunk(page: Page, source: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(chunkUrl(source), async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const stageHeading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

const homeHeading = (page: Page) => stageHeading(page, "Your games");

async function openGame(page: Page) {
  await page.goto("/");
  await button(page, "Start Pocket Lines").click();
  await expect(stageHeading(page, "Overview")).toBeVisible();
}

const expectUnsaved = (page: Page) =>
  expect(
    page.getByText(/^(Draft · not saved|Unsaved changes)$/u).first(),
  ).toBeVisible();

/** Leaves one undoable, unsaved change in the draft. */
async function editDraft(page: Page) {
  await openStage(page, "Targets");
  const shape = await openTargetShape(page);
  await shape
    .getByRole("group", { name: "Volatility profiles" })
    .getByRole("button", { name: /^Low/u })
    .click();
  await closePhonePanelSheet(page);
  await expectUnsaved(page);
}

test.beforeEach(async ({ page }) => {
  // Without idle time, only the test decides when a chunk loads.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
});

test("a missing stage keeps the unsaved draft, which can be saved, retried and reloaded", async ({
  page,
}, info) => {
  await openGame(page);
  await editDraft(page);
  const restore = await removeChunk(page, stageChunks.Optimize);
  await openStage(page, "Optimize");
  await expect(page.getByRole("alert")).toHaveText(failure);
  await expect(stageHeading(page, "Optimize")).toBeFocused();

  // Reload warns first, so one click can't discard the draft.
  const dialog = page.waitForEvent("dialog");
  const reload = button(page, "Reload").click();
  const warning = await dialog;
  expect(warning.type()).toBe("beforeunload");
  await warning.dismiss();
  await reload;
  await expectUnsaved(page);

  // The chunk is still missing.
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toHaveText(failure);

  await saveDraft(page, `Loading ${info.project.name} ${Date.now()}`);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  await restore();
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Optimize", exact: true }),
  ).toContainText("Optimize");
  await expect(page.locator(".studio-view-loading")).toHaveCount(0);
  await expect(stageHeading(page, "Optimize")).toBeFocused();
  await undoDraft(page);
  await expectUnsaved(page);
});

for (const name of ["Jump to", "Keyboard shortcuts"]) {
  test(`recovers a missing ${name} chunk inside Studio`, async ({ page }) => {
    await openGame(page);
    await editDraft(page);
    const restore = await removeChunk(
      page,
      "src/studio/shell/jump-palette.tsx",
    );
    const trigger = button(page, "Jump to");
    const open = () =>
      name === "Jump to" ? trigger.click() : page.keyboard.press("?");
    await trigger.focus();
    await open();

    const error = page.getByRole("alertdialog", { name });
    await expect(error.getByRole("alert")).toHaveText(
      "This part of Studio couldn't load.",
    );
    await error.getByRole("button", { name: "Close" }).click();
    await expect(error).toBeHidden();
    await expect(trigger).toBeFocused();
    await expectUnsaved(page);
    await open();
    await expect(error).toBeVisible();
    await restore();
    await error.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("dialog", { name })).toBeVisible();
    await page.keyboard.press("Escape");
    await expectUnsaved(page);
    await undoDraft(page);
  });
}

test("Reload recovers a saved game on the stage that failed", async ({
  page,
}, info) => {
  await openGame(page);
  await saveDraft(page, `Reload ${info.project.name} ${Date.now()}`);
  const restore = await removeChunk(page, stageChunks.Export);
  await openStage(page, "Export");
  await expect(page.getByRole("alert")).toHaveText(failure);
  await restore();
  await button(page, "Reload").click();
  await expect(stageHeading(page, "Readiness")).toBeVisible();
  await expect(button(page, "Readiness")).toBeVisible();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
});

test("a stage requested after the session expired keeps the draft open", async ({
  page,
  context,
}) => {
  await openGame(page);
  await editDraft(page);
  await context.clearCookies();
  const missing = page.waitForResponse(chunkUrl(stageChunks.Analyze));
  await openStage(page, "Analyze");
  expect((await missing).status()).toBe(404);
  await expect(page.getByRole("alert")).toHaveText(failure);
  await openStage(page, "Targets");
  await expectUnsaved(page);
  await expect(gameMenuTrigger(page)).toBeEnabled();
});

test("a failed preload is silent and doesn't break the visit", async ({
  page,
}) => {
  // On a phone, the stage bar appears under the pointer that opened the game,
  // which already counts as pointing at a stage.
  const restore = await removeChunk(page, stageChunks.Generate);
  const missing = page.waitForResponse(chunkUrl(stageChunks.Generate));
  await openGame(page);
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Generate", exact: true })
    .focus();
  expect((await missing).status()).toBe(404);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await restore();
  await openStage(page, "Generate");
  await expect(page.locator(stageContent.Generate)).toBeVisible();
});

test("preloads the remaining stages one at a time when the browser is idle", async ({
  page,
}) => {
  // The real callback again. Scripts run in the order they were added.
  await page.addInitScript(() => {
    window.requestIdleCallback = (callback) =>
      window.setTimeout(() =>
        callback({ didTimeout: false, timeRemaining: () => 1 }),
      );
    window.cancelIdleCallback = (handle) => window.clearTimeout(handle);
  });
  const release = await holdChunk(page, stageChunks.Optimize);
  const requested: string[] = [];
  const chunks = Object.values(stageChunks).map((source) =>
    chunkUrl(source).replace("**", ""),
  );
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (chunks.includes(pathname)) requested.push(pathname);
  });

  await page.goto("/");
  await expect(welcomeLiveTourButton(page)).toBeVisible();
  expect(requested).toEqual([]);
  // Keyboard activation keeps the pointer off the incoming stage controls,
  // whose hover handlers deliberately request chunks outside the idle queue.
  await button(page, "Start Pocket Lines").press("Enter");
  await expect.poll(() => requested.length).toBeGreaterThan(0);
  expect(new Set(requested)).toEqual(new Set(chunks.slice(0, 1)));
  release();
  await expect.poll(() => new Set(requested)).toEqual(new Set(chunks));
});

test("focus stays on the heading while a delayed stage loads", async ({
  page,
}) => {
  await openGame(page);
  const release = await holdChunk(page, stageChunks.Analyze);
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Analyze", exact: true })
    .click();
  await expect(stageHeading(page, "Parameter sweep")).toBeFocused();
  await expect(page.getByText("Loading Analyze…")).toHaveRole("status");
  // The stage's height is reserved without adding a scrollbar.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight,
    ),
  ).toBeLessThanOrEqual(0);
  release();
  await expect(page.getByText("Loading Analyze…")).toHaveCount(0);
  await expect(stageHeading(page, "Parameter sweep")).toBeFocused();
});

test("a failed account page returns to the game that was open", async ({
  page,
}) => {
  await openGame(page);
  await editDraft(page);
  // Browser Back keeps the draft mounted behind Welcome.
  await page.goBack();
  await page.goBack();
  const restore = await removeChunk(page, "src/accounts/account-page.tsx");
  await button(page, "Your account").click();
  await expect(page.getByRole("alert")).toHaveText(failure);
  await expect(button(page, "Reload")).toBeVisible();

  await restore();
  await button(page, "Try again").click();
  await expect(
    page.getByRole("heading", { name: "Change password" }),
  ).toBeVisible();

  await button(page, "Back to Studio").click();
  await page.goForward();
  await page.goForward();
  await expect(stageHeading(page, "Payout mix")).toBeVisible();
  await expectUnsaved(page);
});

test("a tour that can't load leaves the open game and Welcome in place", async ({
  page,
}) => {
  const restore = await removeChunk(page, "src/tour/controller.tsx");
  await page.goto("/");
  await launchWelcomeLiveTour(page);
  await expect(page.getByRole("alert")).toHaveText(
    "The tour couldn't load. Try again, or reload the page.",
  );
  await expect(welcomeLiveTourButton(page)).toBeFocused();

  await button(page, "Start Pocket Lines").click();
  await editDraft(page);
  await launchTourFromTour(page, /^Start live tour/u);
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(
    "The tour couldn't load. Save your game, then try again or reload.",
  );
  await expect(alert).toBeInViewport();
  await expect(stageHeading(page, "Payout mix")).toBeVisible();
  await expectUnsaved(page);

  await restore();
  await launchTourFromTour(page, /^Start live tour/u);
  await expect(button(page, "End tour").first()).toBeVisible();
  await button(page, "End tour").first().click();
  await expect(stageHeading(page, "Payout mix")).toBeVisible();
  await expect(
    button(page, isPhoneViewport(page) ? "More" : "Tour"),
  ).toBeFocused();
  await expectUnsaved(page);
});

test("opening a game cancels a tour that is still loading", async ({
  page,
}) => {
  const release = await holdChunk(page, "src/tour/controller.tsx");
  await page.goto("/");
  await launchWelcomeLiveTour(page);
  await expect(welcomeLiveTourButton(page)).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await button(page, "Start Pocket Lines").click();
  const loaded = page.waitForResponse(chunkUrl("src/tour/controller.tsx"));
  release();
  await (await loaded).finished();
  // Opening another stage proves that the page went on past the loaded tour.
  await openStage(page, "Targets");
  await expect(stageHeading(page, "Payout mix")).toBeVisible();
  await expect(page.locator("[data-tour-sandbox]")).toHaveCount(0);
});

test("a saved game that is still opening cancels a tour that is still loading", async ({
  page,
}, info) => {
  const title = `Race ${info.project.name} ${Date.now()}`;
  await openGame(page);
  await saveDraft(page, title);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.goto("/");
  const open = button(page, `Open ${title}`);
  await expect(open).toBeVisible();

  const releaseTour = await holdChunk(page, "src/tour/controller.tsx");
  await launchWelcomeLiveTour(page);
  await expect(welcomeLiveTourButton(page)).toHaveAttribute(
    "aria-busy",
    "true",
  );
  let releaseGame = () => {};
  const gameReleased = new Promise<void>((resolve) => (releaseGame = resolve));
  await page.route("**/api/games", async (route) => {
    await gameReleased;
    await route.continue();
  });
  const requested = page.waitForRequest("**/api/games");
  await open.click();
  await requested;
  await expect(welcomeLiveTourButton(page)).not.toHaveAttribute(
    "aria-busy",
    "true",
  );
  const loaded = page.waitForResponse(chunkUrl("src/tour/controller.tsx"));
  releaseTour();
  await (await loaded).finished();
  releaseGame();
  await expect(stageHeading(page, "Overview")).toBeVisible();
  await expect(page.locator("[data-tour-sandbox]")).toHaveCount(0);
});

test("opening Playtest cancels a tour that is still loading", async ({
  page,
}) => {
  const release = await holdChunk(page, "src/tour/controller.tsx");
  await openGame(page);
  await launchTourFromTour(page, /^Start live tour/u);
  await expect(page.getByText("Loading the tour…")).toBeVisible();
  await playtestTrigger(page).click();
  await expect(page.locator(stageContent.Playtest)).toBeVisible();
  await expect(page.getByText("Loading the tour…")).toHaveCount(0);
  const loaded = page.waitForResponse(chunkUrl("src/tour/controller.tsx"));
  release();
  await (await loaded).finished();
  const cabinet = page.locator(stageContent.Playtest);
  const expectSettled = async (spin: number) => {
    await expect(
      cabinet.getByRole("heading", { name: `Spin ${spin}`, exact: true }),
    ).toBeVisible();
    await expect(cabinet.getByText("Settled", { exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Recent spins").getByRole("button"),
    ).toHaveCount(spin);
  };
  // Move focus off the Playtest toggle so Space goes to the cabinet.
  await cabinet.getByRole("img", { name: /reel grid/u }).click();
  await page.keyboard.press("Space");
  await expectSettled(1);
  await expect(page.locator("[data-tour-sandbox]")).toHaveCount(0);

  // Browser Back leaves Playtest open behind Welcome, where Space isn't its.
  await page.goBack();
  await expect(welcomeLiveTourButton(page)).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" })),
  );
  await page.goForward();
  await expectSettled(1);
  await cabinet.getByRole("img", { name: /reel grid/u }).click();
  await page.keyboard.press("Space");
  await expectSettled(2);
});

test("Space leaves a Playtest sign-out confirmation in control", async ({
  page,
}) => {
  await openGame(page);
  await editDraft(page);
  await playtestTrigger(page).click();
  const cabinet = page.locator(stageContent.Playtest);
  await expect(cabinet).toBeVisible();
  const account = await openAccountMenu(page);
  await account.getByRole("button", { name: "Sign out", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.focus();
  await expect(dialog).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(cabinet.getByRole("heading", { name: "Reels" })).toBeVisible();
  await expect(page.getByLabel("Recent spins").getByRole("button")).toHaveCount(
    0,
  );
});

/** The stylesheets that load on demand, stages, account pages and tour alike. */
function onDemandStylesheets(): readonly string[] {
  const manifest = readManifest();
  const found = new Set<string>();
  const collect = (key: string) => {
    const chunk = manifest[key];
    for (const imported of chunk?.imports ?? []) collect(imported);
    for (const file of chunk?.css ?? []) found.add(file);
  };
  collect("index.html");
  const first = new Set(found);
  for (const [key, chunk] of Object.entries(manifest))
    if (chunk.isDynamicEntry) collect(key);
  return [...found].filter((file) => !first.has(file));
}

/**
 * Compares the computed styles of everything on screen with the ones it would
 * have if the on-demand stylesheets had all arrived, in the given order. Both
 * are read in one task, so nothing but the stylesheets can differ.
 */
function styleDifferences(page: Page, stylesheets: readonly string[]) {
  return page.evaluate(async (files) => {
    const loaded = [...document.styleSheets].filter((sheet) =>
      files.some((file) => sheet.href?.endsWith(file)),
    );
    const reordered = await Promise.all(
      files.map(async (file) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.media = "not all";
        link.href = `/${file}`;
        const arrived = new Promise((resolve, reject) => {
          link.onload = resolve;
          link.onerror = reject;
        });
        document.head.append(link);
        await arrived;
        return link;
      }),
    );
    const read = () => {
      // Transitions and animations depend on the moment they are read.
      for (const animation of document.getAnimations()) animation.cancel();
      return [...document.querySelectorAll("body, body *")]
        .filter((element) => element.checkVisibility())
        .flatMap((element) =>
          ["", "::before", "::after"].flatMap((pseudo) => {
            const computed = getComputedStyle(element, pseudo);
            if (pseudo && computed.content === "none") return [];
            const name = `${element.tagName}.${element.getAttribute("class") ?? ""}${pseudo}`;
            const styles = new Map<string, string>();
            for (const property of computed)
              if (!property.startsWith("--"))
                styles.set(property, computed.getPropertyValue(property));
            return [{ name, styles }];
          }),
        );
    };
    const before = read();
    for (const sheet of loaded) sheet.disabled = true;
    for (const link of reordered) link.media = "all";
    const after = read();
    for (const link of reordered) link.remove();
    for (const sheet of loaded) sheet.disabled = false;

    if (before.length !== after.length) return ["Different elements show."];
    const differences = new Set<string>();
    before.forEach(({ name, styles }, index) => {
      for (const [property, value] of styles) {
        const other = after[index]?.styles.get(property);
        if (value !== other)
          differences.add(`${name} ${property}: ${value} became ${other}`);
      }
    });
    return [...differences];
  }, stylesheets);
}

async function expectStylesInAnyOrder(page: Page, view: string) {
  const stylesheets = onDemandStylesheets();
  for (const order of [stylesheets, [...stylesheets].reverse()])
    expect(await styleDifferences(page, order), `${view} styles`).toEqual([]);
}

test("stages look the same whichever order they are first visited in", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openGame(page);
  await saveDraft(page);
  await openStage(page, "Generate");
  await button(page, "Start search").click();
  await expect(
    page.getByRole("region", { name: "Live search" }).getByRole("status"),
  ).toContainText("Search complete", { timeout: 60_000 });
  // Most of Analyze and Export shows only for an opened result.
  const saved = page.getByRole("region", { name: "Saved results" });
  const result = saved.locator("ul.generation-saved button").first();
  await result.click();
  await expect(result).toHaveAttribute("aria-pressed", "true");

  const order = Object.keys(stageChunks) as LazyStage[];
  for (const visits of [order, [...order].reverse()]) {
    await openStage(page, "Game");
    await page.reload();
    await expect(stageHeading(page, "Overview")).toBeVisible();
    for (const stage of visits) {
      if (stage === "Playtest") await playtestTrigger(page).click();
      else await openStage(page, stage);
      await expect(page.locator(stageContent[stage]).first()).toBeVisible();
      if (stage === "Analyze")
        await expect(button(page, "Pool diversity")).toBeEnabled();
      await expectStylesInAnyOrder(page, stage);
      if (stage === "Playtest") {
        // The host stage varies with visit order. The header toggle returns to it.
        await playtestTrigger(page).click();
        await expect(page.locator(stageContent.Playtest)).toBeHidden();
      }
    }
  }
});

test("a tour looks the same whichever stylesheets came first", async ({
  page,
}) => {
  await page.goto("/");
  await launchWelcomeLiveTour(page);
  await expect(button(page, "End tour").first()).toBeVisible();
  await expectStylesInAnyOrder(page, "Tour");
});

/** Holds the check for the open game's result until the test releases it. */
async function holdResultCheck(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/generation/history*", async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

/** Links to a section of the saved game that is open. */
function sectionLink(page: Page, stage: string, section: string) {
  const url = new URL(page.url());
  url.searchParams.set("studio-preview", stage);
  url.searchParams.set("studio-section", section);
  return url.href;
}

const checking = (page: Page) =>
  page.getByText("Checking the result", { exact: true });
const lockNotice = (page: Page) => page.locator(".studio-shell-locked-notice");

for (const [stage, slug, name, opened] of [
  ["export", "package", "Package", "Readiness"],
  ["analyze", "sessions", "Sessions", "Parameter sweep"],
] as const)
  test(`a ${name} link waits for the result check, then opens ${opened} without one`, async ({
    page,
  }) => {
    await openGame(page);
    await saveDraft(page);
    const link = sectionLink(page, stage, slug);
    const release = await holdResultCheck(page);
    await page.goto(link);
    await expect(stageHeading(page, name)).toBeVisible();
    await expect(checking(page)).toHaveRole("status");
    await expect(page.locator(".studio-result-loading")).toBeVisible();
    await expect(page.locator(".ui-skeleton-row")).toHaveCount(4);
    await expect(
      page.locator(".studio-export-flow, .analysis-layout").first(),
    ).toBeHidden();
    await expect(page).toHaveURL(link);
    release();
    await expect(stageHeading(page, opened)).toBeVisible();
    await expect(checking(page)).toHaveCount(0);
    await expect(lockNotice(page)).toContainText(
      "Generate or select a result first",
    );
    await expect(page).not.toHaveURL(new RegExp(`studio-section=${slug}`, "u"));
  });

test("Back works while a result check or a saved game is slow", async ({
  page,
}) => {
  await openGame(page);
  await saveDraft(page);
  const release = await holdResultCheck(page);
  await page.reload();
  await expect(stageHeading(page, "Overview")).toBeVisible();
  await openStage(page, "Analyze");
  await expect(checking(page)).toBeAttached();
  await page.goBack();
  await expect(stageHeading(page, "Overview")).toBeFocused();
  await expect(checking(page)).toHaveCount(0);
  release();
  await expect(page).toHaveURL(/studio-preview=game/u);

  await openStage(page, "Targets");
  await openStage(page, "Generate");
  await clickStudioHome(page);
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  let load = () => {};
  const loaded = new Promise<void>((resolve) => (load = resolve));
  await page.route("**/api/games", async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes('"versionedDraft"')) await loaded;
    await route.continue();
  });
  const requested = page.waitForRequest((request) =>
    (request.postData() ?? "").includes('"versionedDraft"'),
  );
  await page.goBack();
  await expect(page).toHaveURL(/studio-preview=targets/u);
  await requested;
  await page.goBack();
  await expect(page).toHaveURL(/studio-preview=game/u);
  load();
  await expect(stageHeading(page, "Overview")).toBeVisible();
  await expect(page).toHaveURL(/studio-preview=game/u);
});

/** What is open over the page. A hidden stage can keep a closed dialog's nodes. */
const shownLayers = (page: Page) =>
  page
    .locator(
      '[role="dialog"], [role="alertdialog"], [role="tooltip"], [data-radix-popper-content-wrapper]',
    )
    .filter({ visible: true });

// Development builds run effects twice, which hides focus that a closing dialog
// takes back, so these need the built files.
test("Back and Forward close everything over a section and move focus on", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const phone = isPhoneViewport(page);
  const manage = async (name: string) => {
    const menu = await openDraftMenu(page);
    if (phone) await expandManageGame(menu);
    await menu.getByRole("button", { name, exact: true }).click();
  };
  const layers: [string, () => Promise<unknown>][] = [
    ["Jump to", () => page.keyboard.press("Control+k")],
    ["Keyboard shortcuts", () => page.keyboard.press("?")],
    [phone ? "More" : "Game menu", () => openDraftMenu(page)],
    ["Share", () => openShareDialog(page)],
    ["Saved history", () => openSavedHistory(page, "Draft steps")],
    ["Personal library", () => openPersonalLibrary(page)],
    ["Rename", () => manage("Rename")],
    ["Delete", () => manage("Delete permanently")],
    [
      "Preferences",
      async () => {
        const menu = await openDraftMenu(page);
        await menu
          .getByRole("button", { name: "Preferences", exact: true })
          .click();
      },
    ],
    ["Tour", () => openTourPopover(page)],
    ["Tools", () => button(page, "Tools").click()],
    ["Synthesis", () => openTargetTool(page, "Synthesize matching game")],
    ["Maximum return", () => openTargetTool(page, "Maximum return policy")],
    ["Free Spins example", () => openTargetTool(page, "Free Spins example")],
    ["Volatility", () => button(page, phone ? "Change" : "Custom").click()],
    ...(phone
      ? []
      : [
          [
            "Rail tooltip",
            async () => {
              const collapse = button(page, "Collapse rail");
              if (await collapse.isVisible()) await collapse.click();
              await page.mouse.move(700, 400);
              await page
                .getByRole("navigation", { name: "Studio stages" })
                .getByRole("button", { name: /^Generate/u })
                .hover();
            },
          ] as [string, () => Promise<unknown>],
        ]),
    // On phones this opens More.
    ["Account menu", () => openAccountMenu(page)],
  ];
  const open = shownLayers(page);
  await openGame(page);
  await saveDraft(page);
  await openStage(page, "Targets");
  await expectStageLoaded(page);
  for (const [name, show] of layers)
    await test.step(name, async () => {
      await show();
      await expect(open.first()).toBeVisible();
      await page.goBack();
      await expect(stageHeading(page, "Overview")).toBeFocused();
      await expect(open).toHaveCount(0);
      await page.goForward();
      await expect(stageHeading(page, "Payout mix")).toBeFocused();
      await expect(open).toHaveCount(0);

      await show();
      await expect(open.first()).toBeVisible();
      await page.evaluate(() => window.history.go(-2));
      await expect(homeHeading(page)).toBeFocused();
      await expect(open).toHaveCount(0);
      await page.evaluate(() => window.history.go(2));
      await expect(stageHeading(page, "Payout mix")).toBeFocused();
      await expect(open).toHaveCount(0);
    });

  if (!phone) return;
  // Playtest itself is still open after Home, without its menu.
  await playtestTrigger(page).click();
  await button(page, "Auto").click();
  await expect(open.first()).toBeVisible();
  await page.evaluate(() => window.history.go(-2));
  await expect(homeHeading(page)).toBeFocused();
  await expect(open).toHaveCount(0);
  await page.evaluate(() => window.history.go(2));
  await expect(button(page, "Auto")).toBeVisible();
  await expect(open).toHaveCount(0);
});

test("Back to Home closes the menu over an unapplied edit, and keeps the edit", async ({
  page,
}) => {
  await openGame(page);
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Win rules", exact: true })
    .click();
  const resolution = page.getByLabel("Award resolution");
  await expect(resolution).not.toHaveValue("highest");
  await resolution.selectOption("highest");
  await openDraftMenu(page);
  await page.evaluate(() => window.history.go(-2));
  await expect(homeHeading(page)).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "Reopen draft").click();
  await expect(resolution).toHaveValue("highest");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Discard and open puts focus on the new draft’s heading", async ({
  page,
}) => {
  await openGame(page);
  await editDraft(page);
  await page.evaluate(() => window.history.go(-2));
  await button(page, "Start 5×3 Lines").click();
  const ask = page.getByRole("alertdialog");
  await button(page, "Discard and open").click();
  await expect(ask).toHaveCount(0);
  await expect(stageHeading(page, "Overview")).toBeFocused();
});

test.describe("with a result", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("section links open once the check ends, and Export starts on Readiness", async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(180_000);
    await page.goto("/");
    await page
      .getByLabel("Username")
      .fill(isMobile ? "section-links-phone" : "section-links-desktop");
    await page.getByLabel("Password").fill("test");
    await button(page, "Sign in").click();
    await expect(
      page.getByRole("heading", { name: "Your games", exact: true }),
    ).toBeVisible();
    await openGame(page);
    await saveDraft(page);
    await openStage(page, "Generate");
    const start = button(page, "Start search");
    const budget = button(page, "Budget").first();
    await expect(start.or(budget).first()).toBeVisible();
    if (!(await start.isVisible())) await budget.click();
    await start.click();
    await closePhonePanelSheet(page);
    const result = page
      .getByRole("region", { name: "Saved results" })
      .locator("li[data-run-id] button[aria-pressed]")
      .first();
    await expect(result).toBeVisible({ timeout: 60_000 });
    if ((await result.getAttribute("aria-pressed")) !== "true")
      await result.click();
    await expect(result).toHaveAttribute("aria-pressed", "true");

    for (const [stage, slug, name] of [
      ["analyze", "sessions", "Sessions"],
      ["export", "package", "Package"],
    ] as const) {
      const link = sectionLink(page, stage, slug);
      const release = await holdResultCheck(page);
      await page.goto(link);
      await expect(checking(page)).toBeAttached();
      release();
      await expect(checking(page)).toHaveCount(0);
      await expect(stageHeading(page, name)).toBeVisible();
      await expect(page).toHaveURL(link);
      await expect(lockNotice(page)).toHaveCount(0);
      await page.unroute("**/api/generation/history*");
    }
    await expect(page.getByLabel("Generation run")).not.toHaveValue("");

    for (const open of [
      () => openStage(page, "Export"),
      () => button(page, "Review for export").first().click(),
      async () => {
        await page.keyboard.press("g");
        await page.keyboard.press("6");
      },
    ]) {
      await openStage(page, "Analyze");
      await expect(button(page, "Review for export").first()).toBeVisible();
      await open();
      await expect(stageHeading(page, "Readiness")).toBeVisible();
      await expect(page).toHaveURL(/studio-preview=export(?!.*section)/u);
      await button(page, "Package").click();
      await expect(stageHeading(page, "Package")).toBeVisible();
    }
    await openStage(page, "Game");
    await page.goBack();
    await expect(stageHeading(page, "Package")).toBeVisible();
    await page.goBack();
    await expect(stageHeading(page, "Readiness")).toBeVisible();

    const phone = isPhoneViewport(page);
    const layers = shownLayers(page);
    const closesOnBack = async (name: string, open: () => Promise<unknown>) =>
      test.step(name, async () => {
        const place = page.url();
        await expect(layers).toHaveCount(0);
        await open();
        await expect(layers.first()).toBeVisible();
        await page.goBack();
        await expect(page).not.toHaveURL(place);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expect(layers).toHaveCount(0);
        await page.goForward();
        await expect(page).toHaveURL(place);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expect(layers).toHaveCount(0);
      });
    if (phone)
      await closesOnBack("Readiness evidence", () =>
        page.locator("summary[aria-haspopup='dialog']").first().click(),
      );
    await button(page, "Round replay").click();
    await expect(stageHeading(page, "Round replay")).toBeVisible();
    await closesOnBack("Round picker", () =>
      page.getByRole("button", { name: /^Round #/u }).click(),
    );
    if (!phone) return;
    await page.goto(sectionLink(page, "analyze", "sessions"));
    await expect(stageHeading(page, "Sessions")).toBeVisible();
    await openStage(page, "Generate");
    await openStage(page, "Analyze");
    await button(page, "Run sample").click();
    await closesOnBack("Sample setup", () =>
      page
        .getByRole("region", { name: "Sessions", exact: true })
        .getByRole("button", { name: "Edit", exact: true })
        .click(),
    );
  });
});
