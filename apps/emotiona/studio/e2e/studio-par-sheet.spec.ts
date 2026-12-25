import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  isPhoneViewport,
  openSavedHistory,
  openStage,
  saveDraft,
  openUtilityPanel,
} from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const jobs = "/api/generation/jobs";

const holdSpinStudy = {
  version: 1,
  evaluatorVersion: 8,
  streamVersion: 1,
  id: "par-sheet-v8-study",
  modeId: "base",
  dimensions: { reels: 5, rows: 3 },
  modes: [
    {
      id: "base",
      symbols: ["coin", "blank"],
      strips: [
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["blank", "blank", "blank"],
      ],
      lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
      awards: [
        { symbolId: "blank", count: 5, amount: ["1"], quantize: "exact" },
      ],
      winRules: {
        between: "sum",
        stack: "highest",
        wilds: [],
        multipliers: [],
        rules: [
          {
            id: "paylines",
            kind: "line",
            direction: "left-to-right",
            minimum: 3,
            priority: 10,
            exclusive: false,
            overlap: true,
            within: "highest-per-path",
            symbols: ["blank"],
            awards: [],
          },
        ],
      },
    },
    {
      id: "hold-spin",
      parent: "base",
      strips: [
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
        ["coin", "coin", "coin"],
      ],
      gridEffects: {
        repeat: "none",
        limit: 0,
        actions: [
          {
            id: "lock-coins",
            kind: "lock",
            select: { kind: "symbol", id: "coin" },
            scope: "feature",
            values: [["1000000", 1]],
          },
        ],
      },
    },
  ],
  features: [
    {
      modeId: "hold-spin",
      priority: 100,
      trigger: {
        symbolId: "coin",
        from: ["base"],
        entryThreshold: 3,
        timing: "initial",
      },
      behavior: {
        kind: "reset",
        initialSpins: 3,
        carryTriggerHolds: true,
        fullGridBonus: "5000000",
        multiplier: {
          initial: 1,
          increment: 0,
          stepOn: "spin",
          resetPerSpin: false,
          multiplyCoins: false,
        },
      },
    },
  ],
};

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function createAndSignInMember(
  page: Page,
  info: TestInfo,
): Promise<string> {
  const tag = info.project.name === "desktop" ? "d" : "p";
  const username = `par-${tag}-${Date.now().toString(36).slice(-6)}-${randomBytes(2).toString("hex")}`;
  await page.goto("/");
  const origin = new URL(page.url()).origin;

  const rootLogin = await page.request.post("/api/auth/login", {
    headers: { Origin: origin },
    data: { username: "studio-root", password: "test" },
  });
  expect(rootLogin.status(), await rootLogin.text()).toBe(200);

  const created = await page.request.post("/api/admin/accounts", {
    headers: { Origin: origin },
    data: { username, password: "test" },
  });
  expect(created.status(), await created.text()).toBe(201);

  const rootLogout = await page.request.post("/api/auth/logout", {
    headers: { Origin: origin, "Content-Type": "application/json" },
    data: {},
  });
  expect(rootLogout.status()).toBe(204);

  await page.goto("/");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  return username;
}

async function retainVerifiedV8Run(page: Page, owner: string): Promise<string> {
  const id = randomBytes(16).toString("hex");
  const response = await page.request.post(jobs, {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft: holdSpinStudy,
      plan: {
        cap: "20000000",
        exacts: [
          {
            payout: "20000000",
            probability: { numerator: "1", denominator: "1" },
          },
        ],
        ranges: [],
      },
      settings: {
        seedPrefix: Array<number>(24).fill(0),
        seedBudget: 1,
        evidenceSeeds: 0,
        enumerationLimit: 1,
        maxRetained: 1,
      },
    },
  });
  expect(response.status(), await response.text()).toBe(202);
  await expect
    .poll(async () => (await page.request.get(`${jobs}/${id}/result`)).status())
    .toBe(200);
  return id;
}

async function openParSheetInspector(page: Page): Promise<Locator> {
  if (isPhoneViewport(page)) {
    const dialog = page.getByRole("dialog", { name: "PAR sheet export" });
    if (await dialog.isVisible()) return dialog;
    await closePhonePanelSheet(page);
    await closeDraftMenu(page);
    await button(page, "Export & Print").click();
    await dialog.waitFor({ state: "visible" });
    return dialog;
  }
  await openUtilityPanel(page, "Inspector");
  const aside = page.getByRole("complementary", { name: "PAR sheet export" });
  await aside.waitFor({ state: "visible" });
  return aside;
}

async function assertPhoneTouchTargets(container: Locator) {
  const under44 = await container.evaluate((root) => {
    const targets = Array.from(
      root.querySelectorAll<HTMLElement>(
        "button, summary, label.studio-export-checkbox",
      ),
    );
    const bad: { text: string; height: number }[] = [];
    for (const el of targets) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5) {
        bad.push({
          text: (el.textContent ?? "").trim().slice(0, 40),
          height: Number(rect.height.toFixed(1)),
        });
      }
    }
    return bad;
  });
  expect(under44).toEqual([]);
}

test("previews Draft and verified v8 Run PAR sheets, downloads formats, and triggers off-screen print", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name !== "desktop";
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1440, height: 800 },
  );

  const owner = await createAndSignInMember(page, info);
  const v8RunId = await retainVerifiedV8Run(page, owner);

  // 1. Open starter draft -> Export stage with run === null
  await button(page, "Start Pocket Lines").click();
  await openStage(page, "Export");

  // Readiness remains the initial tab even before running Generation.
  await expect(button(page, "Readiness")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(button(page, "Package")).toBeDisabled();
  await expect(button(page, "Round replay")).toBeDisabled();
  if (!phone) {
    await expect(
      page.getByRole("complementary", { name: "Export settings" }),
    ).toBeVisible();
  }

  // 2. Open Draft PAR sheet tab
  const draftSheetPath = "**/api/studio/par-sheet";
  let releaseDraftSheetReply: () => void = () => undefined;
  const draftSheetReply = new Promise<void>((resolve) => {
    releaseDraftSheetReply = resolve;
  });
  await page.route(draftSheetPath, async (route) => {
    await draftSheetReply;
    await route.continue();
  });
  await button(page, "PAR sheet").click();
  const workspace = page.getByTestId("par-sheet-workspace");
  try {
    await expect(workspace.getByRole("status")).toContainText(
      "Generating deterministic PAR sheet",
    );
    await expect(
      workspace.locator(".studio-par-skeleton .ui-skeleton-rows"),
    ).toBeVisible();
  } finally {
    releaseDraftSheetReply();
  }
  await expect(
    workspace.getByText("Draft Math Spec — unverified"),
  ).toBeVisible();
  await expect(
    workspace.getByRole("heading", { name: "Pocket Lines" }),
  ).toBeVisible();
  await page.unroute(draftSheetPath);
  await expect(
    page.getByRole("button", { name: "Go to Generate", exact: true }),
  ).toBeVisible();

  // Viewport geometry checks on default Draft PAR sheet view
  if (phone) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await assertPhoneTouchTargets(workspace);
  } else {
    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(1440);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(800);
  }

  // Navigate sections on Draft PAR sheet
  if (!phone) await expect(button(page, "Print")).toBeEnabled();
  await button(page, "Modes & Reels").click();
  await expect(workspace.getByText(/Total cycle:/u)).toBeVisible();
  await button(page, "Paytable & Rules").click();
  await expect(workspace.getByText(/Paylines/u)).toBeVisible();
  await button(page, "Contributions & Tail").click();
  await expect(workspace.getByText(/Tail odds/u)).toBeVisible();
  await button(page, "Summary & Math").click();

  // Check PAR sheet export inspector defaults (toggles default false)
  const draftInspector = await openParSheetInspector(page);
  await expect(
    draftInspector.getByRole("checkbox", { name: "Full reel strips" }),
  ).not.toBeChecked();
  await expect(
    draftInspector.getByRole("checkbox", { name: "Exact payout ledger" }),
  ).not.toBeChecked();
  if (phone) {
    await assertPhoneTouchTargets(draftInspector);
    await closePhonePanelSheet(page);
  }

  // 3. Select the verified v8 Hold & Spin run and inspect Run PAR sheet
  await saveDraft(page);
  const menu = await openSavedHistory(page, "Runs");
  const history = menu.getByRole("region", { name: "Run history" });
  const entry = history.locator("details", { hasText: v8RunId });
  await entry.locator("summary").click();
  await entry.getByRole("button", { name: "Select verified run" }).click();
  await closeDraftMenu(page);
  await openStage(page, "Export");

  // Wait for Readiness to load, then ensure PAR sheet tab is active (preserved across null -> run!)
  await expect(button(page, "PAR sheet")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(workspace.getByText("Verified Run")).toBeVisible();
  await expect(workspace.getByText(/Evaluator v8/u)).toBeVisible();

  if (phone) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } else {
    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(1440);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(800);
  }

  if (!phone) {
    const preview = workspace.getByRole("region", {
      name: "PAR sheet preview",
    });
    await preview.focus();
    await preview.press("End");
    await expect(
      preview.getByText(/Exact payout ledger is off\./u),
    ).toBeInViewport();
  }

  // Mode pills navigation on v8 composed run
  if (phone) {
    for (const quantile of ["P50", "P95", "P99"]) {
      await expect(
        workspace.getByRole("rowheader", { name: quantile, exact: true }),
      ).toBeVisible();
    }
    const metrics = workspace.locator(".studio-par-metrics").locator("..");
    expect(
      await metrics.evaluate((panel) => panel.scrollWidth - panel.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  await button(page, "Modes & Reels").click();
  const modeGroup = workspace.getByRole("group", { name: "PAR sheet modes" });
  await modeGroup.getByRole("button", { name: "Hold & Spin" }).click();
  await expect(workspace.getByText("lock-coins")).toBeVisible();
  await expect(workspace.getByText(/Grid Effects:/u)).toBeVisible();

  // Feature performance in Contributions & Tail
  await button(page, "Contributions & Tail").click();
  await expect(workspace.getByText("base → hold-spin").first()).toBeVisible();
  if (phone) {
    const feature = workspace.getByRole("region", {
      name: "Feature performance",
    });
    await expect(feature.getByRole("listitem")).toHaveCount(1);
    expect(
      await feature.evaluate((panel) => panel.scrollWidth - panel.clientWidth),
    ).toBeLessThanOrEqual(0);
  }

  // 4. Verify SHA-256 verified Markdown, CSV, and HTML downloads
  await button(page, "Summary & Math").click();
  const runInspector = await openParSheetInspector(page);
  await runInspector.getByRole("tab", { name: "Package", exact: true }).click();
  const reportOption = runInspector.getByRole("checkbox", {
    name: "Math report",
  });
  await reportOption.uncheck();
  await expect(reportOption).not.toBeChecked();
  await reportOption.check();
  await runInspector.getByRole("tab", { name: "PAR sheet" }).click();

  const [mdDownload] = await Promise.all([
    page.waitForEvent("download"),
    runInspector
      .getByRole("button", { name: "Download Markdown (.md)", exact: true })
      .click(),
  ]);
  expect(mdDownload.suggestedFilename()).toMatch(/-par-sheet\.md$/u);
  const mdPath = info.outputPath("run-par-sheet.md");
  await mdDownload.saveAs(mdPath);
  const mdText = await readFile(mdPath, "utf8");
  expect(mdText).toContain("# PAR Sheet:");
  expect(mdText).toContain("verified-run");

  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    runInspector
      .getByRole("button", { name: "Download CSV (.csv)", exact: true })
      .click(),
  ]);
  expect(csvDownload.suggestedFilename()).toMatch(/-par-sheet\.csv$/u);
  const csvPath = info.outputPath("run-par-sheet.csv");
  await csvDownload.saveAs(csvPath);
  const csvText = await readFile(csvPath, "utf8");
  expect(csvText).toContain("verified-run");
  expect(csvText).toContain("hold-spin");

  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    runInspector
      .getByRole("button", { name: "Download HTML (.html)", exact: true })
      .click(),
  ]);
  expect(htmlDownload.suggestedFilename()).toMatch(/-par-sheet\.html$/u);
  const htmlPath = info.outputPath("run-par-sheet.html");
  await htmlDownload.saveAs(htmlPath);
  const htmlText = await readFile(htmlPath, "utf8");
  expect(htmlText).toMatch(/<!doctype html>/iu);
  expect(htmlText).toContain('http-equiv="Content-Security-Policy"');
  expect(htmlText).not.toMatch(/<script\b/iu);

  // The formats are one keyboard-reachable group; a ticked appendix adds a panel.
  const formats = runInspector.getByRole("group", { name: "Download" });
  await expect(formats.getByRole("button")).toHaveCount(3);
  await formats.getByRole("button").first().focus();
  await page.keyboard.press("Tab");
  await expect(
    formats.getByRole("button", { name: "Download CSV (.csv)" }),
  ).toBeFocused();
  await runInspector
    .getByRole("checkbox", { name: "Exact payout ledger" })
    .check();
  await expect(
    workspace.locator("summary").filter({ hasText: /\(\d+ entries\)/u }),
  ).toBeAttached();
  await expect(workspace.getByText(/ledger is off/u)).toHaveCount(0);
  await runInspector
    .getByRole("checkbox", { name: "Exact payout ledger" })
    .uncheck();
  await expect(workspace.getByText(/ledger is off/u)).toBeAttached();

  // 5. Verify off-screen blob: iframe Print / Save PDF trigger and afterprint cleanup
  await page.evaluate(() => {
    const win = window as unknown as Record<string, unknown>;
    win.__parSheetPrintReport = null;
    const origAppend = document.body.appendChild.bind(document.body);
    document.body.appendChild = function <T extends Node>(node: T): T {
      const result = origAppend(node);
      if (
        node instanceof HTMLIFrameElement &&
        node.getAttribute("data-par-sheet-print-frame") === "true"
      ) {
        const origOnload = node.onload;
        node.onload = function (event) {
          const frameWin = node.contentWindow;
          let printed = false;
          if (frameWin) {
            frameWin.print = () => {
              printed = true;
              win.__parSheetPrintReport = {
                printed,
                src: node.src,
                position: node.style.position,
                width: node.style.width,
                height: node.style.height,
                opacity: node.style.opacity,
                pointerEvents: node.style.pointerEvents,
                display: node.style.display,
                hidden: node.hidden,
                ariaHidden: node.getAttribute("aria-hidden"),
                hasSandbox: node.hasAttribute("sandbox"),
                connectedDuringPrint: node.isConnected,
              };
              queueMicrotask(() => {
                frameWin.dispatchEvent(new Event("afterprint"));
              });
            };
          }
          origOnload?.call(this, event);
        };
      }
      return result;
    };
  });

  await closePhonePanelSheet(page);
  await button(page, "Print / Save PDF").click();

  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>).__parSheetPrintReport,
      ),
    )
    .toMatchObject({
      printed: true,
      position: "fixed",
      width: "0px",
      height: "0px",
      opacity: "0",
      pointerEvents: "none",
      hidden: false,
      ariaHidden: "true",
      hasSandbox: false,
      connectedDuringPrint: true,
    });

  const reportSrc = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, unknown>)
          .__parSheetPrintReport as { src: string } | null
      )?.src ?? "",
  );
  expect(reportSrc.startsWith("blob:")).toBe(true);

  // Confirm off-screen iframe was cleaned up on afterprint
  await expect(
    page.locator('iframe[data-par-sheet-print-frame="true"]'),
  ).toHaveCount(0);
});
