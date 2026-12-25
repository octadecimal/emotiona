import {
  expect,
  test,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  PoolSampler,
  deriveSeedFromString,
  projectRoundTimeline,
  verifyArchive,
  type VerifiedRunArchive,
} from "../../../packages/emotiona-consumer/src/index";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  playtestTrigger,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
  openUtilityPanel,
  clickStudioHome,
} from "./studio-panels";

test.use({
  actionTimeout: 15_000,
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

interface ImageFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

interface UploadedAsset {
  readonly assetId: string;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
}

const accent = "#ff8a3d";
const accentRgb = "rgb(255, 138, 61)";
// Obsidian Gold's cabinet background, which the custom accent leaves alone.
const cabinetBg = "#14110e";
const cabinetRgb = "rgb(20, 17, 14)";

// The golden v9 archive holds a PNG and a WebP that the Rust writer accepted.
function fixtureImage(mimeType: string, name: string): ImageFile {
  const checked = verifyArchive(
    readFileSync(
      resolve(
        import.meta.dirname,
        "../../../crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar",
      ),
    ),
  );
  if (!checked.ok) throw new Error(checked.error.message);
  if (checked.archive.kind !== "run-package")
    throw new Error("Expected a run package fixture.");
  const asset = [...(checked.archive.visualKit?.assets.values() ?? [])].find(
    (item) => item.mimeType === mimeType,
  );
  if (!asset) throw new Error(`The v9 fixture has no ${mimeType} artwork.`);
  return { name, mimeType, buffer: Buffer.from(asset.bytes) };
}

const svg = (name: string, source: string): ImageFile => ({
  name,
  mimeType: "image/svg+xml",
  buffer: Buffer.from(source),
});

// Design tools export a declaration, comments and titles. The server strips them.
const gobletSvg = svg(
  "goblet.svg",
  `<?xml version="1.0" encoding="UTF-8"?>
<!-- Exported from a design tool -->
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <title>Goblet</title>
  <path d="M16 8H48L40 36H24Z" fill="#f5be58"/>
  <rect x="28" y="36" width="8" height="14" fill="#c98a2b"/>
  <rect x="20" y="50" width="24" height="6" fill="#f5be58"/>
</svg>`,
);
const logoSvg = svg(
  "logo.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40" viewBox="0 0 160 40"><rect width="160" height="40" rx="10" fill="#4a3b22"/><circle cx="80" cy="20" r="12" fill="${accent}"/></svg>`,
);
const hostileSvgs = [
  svg(
    "script.svg",
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>window.hostileArtworkRan = true</script></svg>`,
  ),
  svg(
    "onload.svg",
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="window.hostileArtworkRan = true"><rect width="10" height="10"/></svg>`,
  ),
];

// Cascade Temple's three most common symbols, so ordinary grids show them all.
const artwork = [
  {
    id: "leaf",
    name: "Jade Leaf",
    label: "PNG · 16 × 16 px",
    file: fixtureImage("image/png", "leaf.png"),
  },
  {
    id: "scroll",
    name: "Relic Scroll",
    label: "WebP · 16 × 16 px",
    file: fixtureImage("image/webp", "scroll.webp"),
  },
  {
    id: "chalice",
    name: "Gold Goblet",
    label: "SVG · 64 × 64 px",
    file: gobletSvg,
  },
] as const;

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
}

/**
 * Checks every Playtest button except the Recent Spins history, whose pills are
 * compact on every screen, as are the Stop rule checkboxes.
 */
async function expectTouchTargets(playtest: Locator) {
  const small = await playtest
    .locator("button:not(.pt-spin-pill)")
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        const { height } = element.getBoundingClientRect();
        return height > 0 && height < 43.5
          ? [`${element.textContent.trim().slice(0, 40)}: ${height}px`]
          : [];
      }),
    );
  expect(small).toEqual([]);
}

/** Waits until the browser has decoded the image, not only requested it. */
async function expectDecoded(image: Locator, src: string | RegExp) {
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", src);
  await expect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

/**
 * Fixes random byte arrays of one length while an action runs. Session and
 * search seeds become repeatable, and the server still does the real work.
 */
async function withFixedRandom(
  page: Page,
  seed: { readonly length: number; readonly byte: number },
  action: () => Promise<void>,
) {
  await page.evaluate(({ length, byte }) => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (bytes) => {
      if (bytes instanceof Uint8Array && bytes.length === length) {
        bytes.fill(byte);
        return bytes;
      }
      return random(bytes);
    };
  }, seed);
  try {
    await action();
  } finally {
    await page.evaluate(() => {
      Reflect.deleteProperty(crypto, "getRandomValues");
    });
  }
}

async function openGameView(page: Page, name: string) {
  await closePhonePanelSheet(page);
  await button(page.getByRole("group", { name: "Game views" }), name).click();
}

async function readMathHash(page: Page) {
  await openGameView(page, "Features");
  const hash = page.getByLabel("Math hash");
  await expect(hash).toHaveText(/^[a-f0-9]{64}$/u);
  return (await hash.textContent()) ?? "";
}

/** Opens the stage inspector, whose phone sheet takes the inspector's title. */
async function openInspector(page: Page, title: string) {
  await openUtilityPanel(page, "Inspector");
  return utilityPanel(page, title);
}

function sendImage(page: Page, scope: Locator, label: string, file: ImageFile) {
  const sent = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /^\/api\/games\/[^/]+\/assets$/u.test(new URL(response.url()).pathname),
  );
  return Promise.all([
    sent,
    scope.getByLabel(`${label} file`, { exact: true }).setInputFiles(file),
  ]).then(([response]) => response);
}

async function upload(
  page: Page,
  scope: Locator,
  label: string,
  file: ImageFile,
) {
  const response = await sendImage(page, scope, label, file);
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as UploadedAsset;
}

async function openSymbol(page: Page, name: string) {
  await closePhonePanelSheet(page);
  await button(
    page.getByRole("group", { name: "Symbol library" }),
    name,
  ).click();
  const inspector = utilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name, exact: true }),
  ).toBeVisible();
  return inspector.getByRole("region", { name: "Custom Artwork" });
}

/** Checks the saved game's artwork and theme, as drawn from its own assets. */
async function expectThemedGame(
  page: Page,
  gameId: string,
  assets: ReadonlyMap<string, UploadedAsset>,
  logo: UploadedAsset,
) {
  const assetUrl = ({ assetId }: UploadedAsset) =>
    `/api/games/${gameId}/assets/${assetId}`;
  await openGameView(page, "Symbols");
  const library = page.getByRole("group", { name: "Symbol library" });
  for (const { id, name } of artwork)
    await expectDecoded(
      button(library, name).locator("img"),
      assetUrl(assets.get(id)!),
    );
  await openGameView(page, "Theme");
  await button(page, /^Accent #/u).click();
  await expect(page.getByLabel("Accent hex", { exact: true })).toHaveValue(
    accent,
  );
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("radiogroup", { name: "Symbol frame" })
      .getByRole("radio", { name: "Pill" }),
  ).toHaveAttribute("aria-checked", "true");
  await openGameView(page, "Overview");
  await expectDecoded(
    page.locator(".studio-overview-masthead img"),
    assetUrl(logo),
  );
}

async function runPreview(page: Page) {
  await openStage(page, "Generate");
  const saved = page.getByRole("region", { name: "Saved results" });
  const presets = page.getByRole("group", { name: "Budget preset" });
  const openRunRail = async () => {
    if (await presets.isVisible()) return;
    const budget = button(
      page.getByRole("region", { name: "Live search" }),
      "Budget",
    );
    const runTab = page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Run" });
    await expect(budget.or(runTab).first()).toBeVisible({ timeout: 30_000 });
    await ((await runTab.isVisible()) ? runTab : budget).click();
    await expect(presets).toBeVisible();
  };
  await openRunRail();
  await button(
    page.getByRole("group", { name: "Budget preset" }),
    "Preview",
  ).click();
  const admitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  // The search seed prefix is the only 24-byte random value Studio draws.
  await withFixedRandom(page, { length: 24, byte: 0 }, async () => {
    await button(page, "Start search").click();
    await admitted;
  });
  const job = await admitted;
  expect(job.status(), await job.text()).toBe(202);
  const { id } = (await job.json()) as { id: string };
  await expect
    .poll(
      async () =>
        (await page.request.get(`/api/generation/jobs/${id}/result`)).status(),
      { timeout: 45_000 },
    )
    .toBe(200);
  await closePhonePanelSheet(page);
  const result = saved.locator(`li[data-run-id="${id}"] button`).first();
  await expect(result).toBeVisible({ timeout: 15_000 });
  if ((await result.getAttribute("aria-pressed")) !== "true")
    await result.click();
  await expect(result).toHaveAttribute("aria-pressed", "true");
  return id;
}

async function downloadFrom(
  page: Page,
  scope: Locator | Page,
  name: string,
  path: string,
) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    button(scope, name).click(),
  ]);
  await download.saveAs(path);
  return download.suggestedFilename();
}

/** A seed label whose round ends on a grid that shows every uploaded symbol. */
function findArtworkRound(archive: VerifiedRunArchive) {
  const sampler = new PoolSampler(archive);
  for (let index = 0; index < 512; index += 1) {
    const seed = `visual-kit-${index}`;
    const { poolIndex } = sampler.sampleBySeed(deriveSeedFromString(seed), 0);
    const timeline = projectRoundTimeline(archive, poolIndex);
    const grid = timeline.at(-1)?.grid?.flat() ?? [];
    if (artwork.every(({ id }) => grid.includes(id)))
      return { seed, lastFrame: timeline.length - 1, grid };
  }
  throw new Error("No retained round ends with every uploaded symbol.");
}

/** Every cell with an uploaded symbol shows its image from archive memory. */
async function expectVerifierArtwork(
  page: Page,
  gridName: string,
  grid: readonly (string | null)[],
) {
  const cabinet = page.getByLabel(gridName);
  for (const { id } of artwork) {
    const images = cabinet
      .getByTitle(new RegExp(`: ${id}$`, "u"))
      .locator("img");
    await expect(images).toHaveCount(grid.filter((cell) => cell === id).length);
    await expectDecoded(images.first(), /^blob:/u);
  }
}

test("carries uploaded artwork and a custom theme from Studio to a signed-out /verify", async ({
  page,
  browser,
  isMobile,
}, info) => {
  test.setTimeout(150_000);
  const viewport = isMobile
    ? { width: 390, height: 844 }
    : { width: 1280, height: 800 };
  const title = `Themed Temple ${randomBytes(3).toString("hex")}`;
  const assets = new Map<string, UploadedAsset>();
  const assetResponses = new Map<string, Response>();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (
      response.request().resourceType() === "image" &&
      /^\/api\/games\/[^/]+\/assets\/[a-f0-9]{64}$/u.test(pathname) &&
      !assetResponses.has(pathname)
    )
      assetResponses.set(pathname, response);
  });
  const savedGameId = () => {
    const id = new URL(page.url()).searchParams.get("studio-draft");
    if (!id) throw new Error("Expected a saved game in the address.");
    return id;
  };

  let originalId = "";
  let mathHash = "";
  await test.step("sign in and save a game", async () => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page
      .getByLabel("Username")
      .fill(
        info.project.name === "desktop"
          ? "visual-kit-desktop"
          : "visual-kit-phone",
      );
    await page.getByLabel("Password").fill("test");
    await button(page, "Sign in").click();
    await button(page, "Start Cascade Free Spins").click();
    await saveDraft(page, title);
    originalId = savedGameId();
    mathHash = await readMathHash(page);
  });

  await test.step("upload PNG, WebP and SVG artwork", async () => {
    await openGameView(page, "Symbols");
    for (const { id, name, label, file } of artwork) {
      const card = await openSymbol(page, name);
      const asset = await upload(page, card, "Upload artwork", file);
      expect(asset.mimeType).toBe(file.mimeType);
      assets.set(id, asset);
      const url = `/api/games/${originalId}/assets/${asset.assetId}`;
      await expect(card.getByText(label)).toBeVisible();
      await expectDecoded(card.locator("img"), url);

      await expect.poll(() => assetResponses.get(url)?.status()).toBe(200);
      const headers = await assetResponses.get(url)!.allHeaders();
      expect(headers).toMatchObject({
        "content-type": file.mimeType,
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      });
      expect(headers.vary?.split(/,\s*/u)).toContain("Cookie");
    }
    const stored = await page.request.get(
      `/api/games/${originalId}/assets/${assets.get("chalice")!.assetId}`,
    );
    const sanitized = await stored.text();
    expect(sanitized).toMatch(/^<svg [^>]*>.*<path /su);
    expect(sanitized).not.toMatch(/<\?xml|<!--|<title/u);
  });

  await test.step("reject SVG that carries script", async () => {
    const card = await openSymbol(page, "Gold Goblet");
    const image = card.locator("img");
    const before = await image.getAttribute("src");
    for (const file of hostileSvgs) {
      const response = await sendImage(page, card, "Replace artwork", file);
      expect(response.status()).toBe(422);
      await expect(card.getByRole("alert")).toContainText(
        /invalid SVG artwork/iu,
      );
      await expect(image).toHaveAttribute("src", before!);
    }
    expect(
      await page.evaluate(() => Reflect.has(window, "hostileArtworkRan")),
    ).toBe(false);
    const list = await page.request.get(`/api/games/${originalId}/assets`);
    expect(await list.json()).toMatchObject({ gameCount: artwork.length });
  });

  let logo: UploadedAsset | undefined;
  await test.step("author a theme with undo and redo", async () => {
    await openGameView(page, "Theme");
    const phone = isPhoneViewport(page);
    if (phone) await button(page, /Studio Slate Preset/u).click();
    await button(page, "Obsidian Gold").click();
    await expect(
      page.getByRole("img", { name: "Obsidian Gold theme preview" }),
    ).toBeVisible();
    const sample = await page
      .locator(".studio-theme-colors .studio-theme-swatch")
      .first()
      .boundingBox();
    expect([sample?.width, sample?.height]).toEqual([24, 14]);
    const reelCell = await page
      .locator(".studio-theme-cell")
      .first()
      .boundingBox();
    if (!phone)
      expect(reelCell!.width / reelCell!.height).toBeCloseTo(30 / 19, 1);
    else expect(reelCell!.height).toBe(42);
    await button(page, /^Accent #/u).click();
    const accentInput = page.getByLabel("Accent hex", { exact: true });
    await accentInput.fill(accent);
    await expect(accentInput).toHaveValue(accent);
    await closePhonePanelSheet(page);
    const frames = page.getByRole("radiogroup", { name: "Symbol frame" });
    const pill = frames.getByRole("radio", { name: "Pill" });
    await pill.click();
    await expect(pill).toHaveAttribute("aria-checked", "true");
    await undoDraft(page);
    await expect(
      frames.getByRole("radio", { name: "Rounded" }),
    ).toHaveAttribute("aria-checked", "true");
    await undoDraft(page);
    await button(page, /^Accent #/u).click();
    await expect(accentInput).toHaveValue("#e8b954");
    await closePhonePanelSheet(page);
    await expect(
      page.getByRole("img", { name: "Obsidian Gold theme preview" }),
    ).toBeVisible();
    await redoDraft(page);
    await button(page, /^Accent #/u).click();
    await expect(accentInput).toHaveValue(accent);
    await closePhonePanelSheet(page);
    await redoDraft(page);
    await expect(pill).toHaveAttribute("aria-checked", "true");

    await button(page, /^Game logo/u).click();
    const panel = await openUtilityPanel(page, "Inspector");
    logo = await upload(page, panel, "Upload logo", logoSvg);
    const preview = page
      .getByRole("img", { name: "Custom theme preview" })
      .locator("img.studio-game-logo");
    const logoUrl = `/api/games/${originalId}/assets/${logo.assetId}`;
    await closePhonePanelSheet(page);
    await expectDecoded(preview, logoUrl);
    await undoDraft(page);
    await expect(preview).toHaveCount(0);
    await button(page, /^Game logo/u).click();
    await expect(button(panel, "Upload logo")).toBeVisible();
    await closePhonePanelSheet(page);
    await redoDraft(page);
    await expectDecoded(preview, logoUrl);
    await expectNoHorizontalOverflow(page);
    expect(await readMathHash(page)).toBe(mathHash);
  });
  if (!logo) throw new Error("Expected an uploaded logo.");
  const gameLogo = logo;

  const welcome = page.getByRole("region", { name: "Saved Lines drafts" });
  const returnToWelcome = async () => {
    await clickStudioHome(page);
    await welcome.getByLabel("Search saved games").fill(title);
  };
  await test.step("save and reopen", async () => {
    await saveDraft(page);
    await returnToWelcome();
    await button(welcome, `Open ${title}`).click();
    await expect(
      page.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    expect(savedGameId()).toBe(originalId);
    await expectThemedGame(page, originalId, assets, gameLogo);
    expect(await readMathHash(page)).toBe(mathHash);
  });

  await test.step("duplicate with artwork and logo", async () => {
    await returnToWelcome();
    await button(welcome, `Actions for ${title}`).click();
    await button(page, `Duplicate ${title}`).click();
    await button(welcome, `Open ${title} (Copy)`).click();
    await expect(
      page.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    const copyId = savedGameId();
    expect(copyId).not.toBe(originalId);
    await expectThemedGame(page, copyId, assets, gameLogo);
    expect(await readMathHash(page)).toBe(mathHash);
  });

  // Every later step uses the copy, so it also proves the copied files export.
  const gameId = savedGameId();
  await test.step("play the themed cabinet", async () => {
    const playtest = page.getByRole("region", {
      name: "Emotiona Studio Interactive Playtest",
    });
    await withFixedRandom(page, { length: 16, byte: 1 }, async () => {
      await playtestTrigger(page).click();
      await expect(playtest).toBeVisible();
    });
    await expect(playtest).toHaveAttribute("data-symbol-frame", "pill");
    await expect(playtest).toHaveCSS("--tk-accent", accent);
    await expect(playtest).toHaveCSS("--tk-cabinet-bg", cabinetBg);
    await expect(playtest.locator(".pt-cabinet")).toHaveCSS(
      "background-color",
      cabinetRgb,
    );
    const spin = playtest.getByRole("button", { name: /^Spin · 1×/u });
    await expect(spin).toHaveCSS("background-color", accentRgb);
    await expectDecoded(
      playtest.locator("img.pt-cabinet-logo"),
      `/api/games/${gameId}/assets/${gameLogo.assetId}`,
    );

    await button(playtest, "Turbo").click();
    await spin.click();
    await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
    for (const { id } of artwork) {
      const cells = playtest.locator(`.pt-cell[data-symbol="${id}"]`);
      const images = cells.locator("img");
      await expectDecoded(
        images.first(),
        `/api/games/${gameId}/assets/${assets.get(id)!.assetId}`,
      );
      await expect(images).toHaveCount(await cells.count());
    }
    await expectNoHorizontalOverflow(page);
    if (isMobile) await expectTouchTargets(playtest);
    await openStage(page, "Game");
  });

  const runId = await test.step("generate a Preview run", () =>
    runPreview(page));

  const archivePath = info.outputPath("visual-kit.tar");
  await test.step("export a v9 package with the visual kit", async () => {
    await openStage(page, "Export");
    await expect(page.getByRole("heading", { name: "Verified" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByLabel("Generation run")).toHaveValue(runId);
    await button(page, "Package").click();
    const settings = await openInspector(page, "Export settings");
    await settings
      .getByRole("tablist", { name: "Export inspector view" })
      .getByRole("tab", { name: "Package", exact: true })
      .click();
    const visualKit = settings.getByRole("checkbox", { name: "Visual kit" });
    await expect(visualKit).toBeEnabled();
    await expect(visualKit).not.toBeChecked();
    await expect(visualKit).toHaveAccessibleDescription(
      "Theme, symbol styles and 4 artwork files.",
    );
    await visualKit.check();
    await closePhonePanelSheet(page);
    expect(
      await downloadFrom(page, page, "Verify and download", archivePath),
    ).toBe("emotiona-rounds.tar");
    await closePhonePanelSheet(page);
    await expect(
      page.getByRole("group", { name: "Package files" }),
    ).toContainText("visual-kit.json");

    const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
    if (!consumer) throw new Error("Expected the built Rust package consumer.");
    const reopened = spawnSync(consumer, ["--run", archivePath, "0"], {
      encoding: "utf8",
    });
    expect(reopened.status, reopened.error?.message ?? reopened.stderr).toBe(0);
    expect(reopened.stdout).toContain(`Run ${runId} (Verified)`);
    expect(reopened.stdout).toContain("Archive version 9");
  });

  await test.step("preview and download a visual PAR sheet", async () => {
    await button(page, "PAR sheet").click();
    const sheet = page.getByTestId("par-sheet-workspace");
    await expect(sheet.getByText("Verified Run")).toBeVisible();
    let inspector = await openInspector(page, "PAR sheet export");
    await inspector
      .getByRole("checkbox", { name: "Include visual theme & artwork" })
      .check();
    await closePhonePanelSheet(page);
    const visuals = sheet.getByRole("region", {
      name: "Visual theme & artwork",
    });
    const thumbnails = visuals.getByRole("list", { name: "Symbol artwork" });
    for (const { name, file } of artwork)
      await expectDecoded(
        thumbnails
          .getByRole("listitem")
          .filter({ hasText: name })
          .locator("img"),
        new RegExp(`^data:${file.mimeType.replace("+", "\\+")};base64,`, "u"),
      );
    await expectDecoded(
      visuals.locator("img.studio-game-logo"),
      /^data:image\/svg\+xml;base64,/u,
    );
    const swatch = visuals
      .getByRole("list", { name: "Theme palette" })
      .getByRole("listitem")
      .filter({ hasText: accent });
    await expect(swatch.locator("i")).toHaveCSS("background-color", accentRgb);
    await expectNoHorizontalOverflow(page);
    if (isMobile) {
      const undersized = await visuals.evaluate((panel) =>
        Array.from(panel.querySelectorAll<HTMLElement>("*"))
          .filter((element) => {
            if (
              element.closest(
                ".ui-eyebrow, .ui-sr-only, .studio-preview-sr-only",
              ) ||
              !element.getClientRects().length ||
              !Array.from(element.childNodes).some(
                (child) =>
                  child.nodeType === Node.TEXT_NODE &&
                  child.textContent?.trim(),
              )
            )
              return false;
            return parseFloat(getComputedStyle(element).fontSize) < 12;
          })
          .map((element) => element.textContent),
      );
      expect(undersized).toEqual([]);
    }

    inspector = await openInspector(page, "PAR sheet export");
    const assetIds = [...assets.values(), gameLogo].map(
      ({ assetId }) => assetId,
    );
    for (const [label, extension, heading] of [
      ["Download HTML (.html)", "html", "Visual Theme &amp; Symbol Artwork"],
      ["Download Markdown (.md)", "md", "## Visual Theme & Symbol Artwork"],
      ["Download CSV (.csv)", "csv", "[VISUAL_THEME]"],
    ] as const) {
      const path = info.outputPath(`par-sheet.${extension}`);
      expect(await downloadFrom(page, inspector, label, path)).toMatch(
        new RegExp(`-par-sheet\\.${extension}$`, "u"),
      );
      const text = await readFile(path, "utf8");
      expect(text).toContain(heading);
      expect(text).toContain(accent);
      for (const assetId of assetIds) expect(text).toContain(assetId);
      const embedded = text.match(/<img [^>]*src="data:image\//gu) ?? [];
      // HTML embeds each file once. The text formats carry metadata only.
      expect(embedded).toHaveLength(extension === "html" ? 4 : 0);
      if (extension === "html") expect(text).toContain("img-src data:;");
      else expect(text).not.toContain("base64,");
    }
    await closePhonePanelSheet(page);
  });
  expect(pageErrors).toEqual([]);

  const checked = verifyArchive(await readFile(archivePath));
  if (!checked.ok) throw new Error(checked.error.message);
  const { archive } = checked;
  if (archive.kind !== "run-package")
    throw new Error("Expected a run package.");
  expect(archive.version).toBe(9);
  expect(archive.mathHash).toBe(mathHash);
  expect([...(archive.visualKit?.assets.keys() ?? [])].sort()).toEqual(
    [...assets.values(), gameLogo].map(({ assetId }) => assetId).sort(),
  );

  await test.step("verify and replay offline, signed out", async () => {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      viewport,
    });
    try {
      const visitor = await context.newPage();
      const visitorErrors: string[] = [];
      visitor.on("pageerror", (error) => visitorErrors.push(error.message));
      // The release server serves the built page, as members get it.
      const origin = `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT}`;
      await visitor.goto(`${origin}/verify`, { waitUntil: "networkidle" });
      expect(
        (await visitor.request.get(`${origin}/api/auth/me`)).status(),
      ).toBe(401);
      const requests: string[] = [];
      visitor.on("request", (request) => {
        // Artwork loads from memory through blob: URLs. Lazy fonts are static.
        if (
          request.resourceType() !== "font" &&
          !request.url().startsWith("blob:")
        )
          requests.push(request.url());
      });
      await visitor
        .getByLabel("Choose an Emotiona .tar archive")
        .setInputFiles(archivePath);
      await expect(
        visitor.getByRole("heading", { name: "Every offline check passed" }),
      ).toBeVisible();
      const stages = visitor
        .getByLabel("Verification stages")
        .locator("[data-stage]");
      await expect(stages).toHaveCount(8);
      for (const stage of await stages.all())
        await expect(stage).toHaveAttribute("data-status", "pass");
      await expect(visitor.locator('[data-stage="visual-kit"]')).toContainText(
        "Visual Kit",
      );

      const round = findArtworkRound(archive);
      const tab = (name: string) => visitor.getByRole("tab", { name });
      await tab("Playtest").click();
      await button(visitor, "Instant").click();
      const phoneVerifier = (visitor.viewportSize()?.width ?? 1280) <= 640;
      if (phoneVerifier) await button(visitor, "Seed").click();
      await visitor
        .getByRole("checkbox", { name: "Deterministic seed", exact: true })
        .check();
      await visitor.getByLabel("Deterministic seed value").fill(round.seed);
      if (phoneVerifier) await button(visitor, "Close details").click();
      await button(visitor, "Spin · 1×").click();
      await expect(visitor.locator(".verifier-beat")).toHaveText("Settled");
      const expectTheme = async (selector: string) => {
        const stage = visitor.locator(selector);
        await expect(stage).toHaveAttribute("data-symbol-frame", "pill");
        await expect(stage).toHaveCSS("--tk-accent", accent);
        await expect(stage.locator(".verifier-grid-cabinet")).toHaveCSS(
          "background-color",
          cabinetRgb,
        );
        await expectDecoded(stage.locator("img.verifier-kit-logo"), /^blob:/u);
      };
      await expectTheme(".verifier-playtest .verifier-cabinet-stage");
      await expectVerifierArtwork(visitor, "Playtest cabinet grid", round.grid);
      await expectNoHorizontalOverflow(visitor);

      await button(visitor, "Inspect in Replay").click();
      await expect(tab("Round replay")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await visitor
        .getByLabel("Event timeline scrubber")
        .fill(String(round.lastFrame));
      await expectTheme(".verifier-replay .verifier-cabinet-stage");
      await expectVerifierArtwork(visitor, "Replay frame grid", round.grid);
      await expectNoHorizontalOverflow(visitor);
      expect(requests).toEqual([]);
      expect(visitorErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
