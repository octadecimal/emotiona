import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  expectStageLoaded,
  openStage,
  gameMenuTrigger,
  isPhoneViewport,
  openDraftMenu,
  playtestTrigger,
} from "./studio-panels";
import {
  expectNoPageScroll,
  rect,
  searchStarter,
  setInspector,
  setLayoutWidth,
  setRail,
} from "./wide-layout";
import { launchWelcomeLiveTour, welcomeLiveTourButton } from "./tour-steps";

test.use({ storageState: { cookies: [], origins: [] } });

const storageKey = "emotiona:studio-preferences";

function ownerFor(projectName: string): string {
  return projectName === "desktop"
    ? "preferences-desktop"
    : "preferences-phone";
}

async function signIn(page: Page, owner: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(welcomeLiveTourButton(page)).toBeVisible();
}

async function openOrchard(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await expect(gameMenuTrigger(page)).toBeVisible();
}

async function openPlaytest(page: Page): Promise<Locator> {
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  return playtest;
}

function preferencesDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Studio preferences" });
}

async function openPreferences(page: Page): Promise<Locator> {
  const dialog = preferencesDialog(page);
  if (await dialog.isVisible()) return dialog;
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Preferences", exact: true }).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closePreferences(page: Page): Promise<void> {
  const dialog = preferencesDialog(page);
  if (!(await dialog.isVisible())) return;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

function radio(dialog: Locator, group: string, name: string): Locator {
  return dialog
    .getByRole("radiogroup", { name: group })
    .getByRole("radio", { name, exact: true });
}

async function readStoredPreferences(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), storageKey);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const fits = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );
  expect(fits).toBe(true);
}

async function expectPhoneTouchTargets(dialog: Locator): Promise<void> {
  const small = await dialog.evaluate((root) =>
    [...root.querySelectorAll("button, select, input")]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .map((element) => ({
        label: (
          element.getAttribute("aria-label") ??
          element.textContent?.trim() ??
          element.tagName
        ).slice(0, 40),
        height: Math.round(element.getBoundingClientRect().height),
      }))
      .filter((item) => item.height < 44),
  );
  expect(small).toEqual([]);
}

async function expectPreferencesSurface(
  page: Page,
  phone: boolean,
  returnFocusTarget: Locator,
): Promise<void> {
  const dialog = await openPreferences(page);
  const close = dialog.getByRole("button", { name: "Close preferences" });
  if (phone) {
    await expect(dialog).toHaveClass(/studio-prefs-sheet/u);
    await expect(close).toBeInViewport({ ratio: 1 });
    await expectPhoneTouchTargets(dialog);
  } else {
    await expect(dialog).toHaveClass(/studio-prefs-popover/u);
    await expect(close).toHaveCount(0);
    await expect(dialog).toBeInViewport({ ratio: 1 });
  }
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(returnFocusTarget).toBeFocused();
}

test("opens Preferences from the Game menu / More sheet in Game and Playtest on desktop and phone widths", async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(90_000);
  await signIn(page, ownerFor(testInfo.project.name));
  await openOrchard(page);

  const widths = isMobile
    ? [
        { width: 390, height: 844 },
        { width: 375, height: 667 },
        { width: 320, height: 640 },
      ]
    : [
        { width: 1280, height: 800 },
        { width: 1600, height: 900 },
      ];
  for (const size of widths) {
    await page.setViewportSize(size);
    const trigger = gameMenuTrigger(page);
    await expect(trigger).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (isMobile) {
      const box = await trigger.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await expectPreferencesSurface(page, isMobile, trigger);
  }

  await openPlaytest(page);
  const playtestBtn = gameMenuTrigger(page);
  await expect(playtestBtn).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectPreferencesSurface(page, isMobile, playtestBtn);
});

test("syncs master sound, volume, and stage bells with Playtest, Generate, and Optimize and persists across reload", async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(120_000);
  const owner = ownerFor(testInfo.project.name);
  await signIn(page, owner);
  await openOrchard(page);

  let dialog = await openPreferences(page);
  const master = dialog.getByRole("switch", { name: "Master sound" });
  await expect(master).toHaveAttribute("aria-checked", "true");
  await master.click();
  await expect(master).toHaveAttribute("aria-checked", "false");
  await expect(dialog.getByRole("button", { name: "Test" })).toBeDisabled();
  await master.click();
  await expect(master).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("button", { name: "Test" })).toBeEnabled();
  await dialog.getByRole("slider", { name: "Master volume" }).fill("40");
  await expect(dialog.getByText("40%", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Test" }).click();

  const playtestSwitch = dialog.getByRole("switch", {
    name: "Playtest spins & wins",
  });
  await playtestSwitch.click();
  await expect(playtestSwitch).toHaveAttribute("aria-checked", "false");
  await closePreferences(page);

  // Playtest bell reflects the category and turns it back on.
  const playtest = await openPlaytest(page);
  const bell = playtest.getByRole("button", { name: /Sound (on|off)/u });
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  await bell.click();
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  dialog = await openPreferences(page);
  await expect(
    dialog.getByRole("switch", { name: "Playtest spins & wins" }),
  ).toHaveAttribute("aria-checked", "true");
  await closePreferences(page);
  await playtestTrigger(page).click();
  await expect(playtest).toBeHidden();

  // Optimize bell starts off and follows its category switch.
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Optimize", exact: true })
    .click();
  const optimizeBell = page.getByRole("button", { name: /^Chimes /u });
  // The playback bar, and its bell, appear once a search is running.
  await page.locator('[data-tour="optimize-run"]').click();
  await expect(optimizeBell).toHaveAttribute("aria-pressed", "false");
  dialog = await openPreferences(page);
  const optimizeSwitch = dialog.getByRole("switch", {
    name: "Optimize GA breakthroughs & target",
  });
  await optimizeSwitch.click();
  await expect(optimizeSwitch).toHaveAttribute("aria-checked", "true");
  await closePreferences(page);
  await expect(optimizeBell).toHaveAttribute("aria-pressed", "true");

  if (!isMobile) {
    // Generate's bell appears once a search has frames to play.
    await page.goto("/");
    await page.getByRole("button", { name: "Quick start" }).click();
    await page.getByRole("button", { name: "Continue to Generate" }).click();
    await expectStageLoaded(page);
    const budgetPreset = page.getByRole("group", { name: "Budget preset" });
    if (!(await budgetPreset.isVisible().catch(() => false))) {
      await page
        .getByRole("tablist", { name: "Inspector views" })
        .getByRole("tab", { name: "Run" })
        .click();
    }
    await budgetPreset
      .getByRole("button", { name: "Preview", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Start search", exact: true })
      .click();
    const generateBell = page.getByRole("button", {
      name: /^Chimes (on|off)$/u,
    });
    await expect(generateBell).toBeVisible({ timeout: 30_000 });
    await expect(generateBell).toHaveAttribute("aria-pressed", "true");
    dialog = await openPreferences(page);
    await dialog
      .getByRole("switch", { name: "Generate bucket milestones" })
      .click();
    await closePreferences(page);
    await expect(generateBell).toHaveAttribute("aria-pressed", "false");
    await generateBell.click();
    dialog = await openPreferences(page);
    await expect(
      dialog.getByRole("switch", { name: "Generate bucket milestones" }),
    ).toHaveAttribute("aria-checked", "true");
    await closePreferences(page);
  }

  const stored = JSON.parse((await readStoredPreferences(page)) ?? "null") as {
    sound: {
      enabled: boolean;
      volume: number;
      categories: Record<string, boolean>;
    };
  } | null;
  expect(stored?.sound).toEqual({
    enabled: true,
    volume: 0.4,
    categories: { playtest: true, generation: true, optimization: true },
  });

  await page.reload();
  await expect(gameMenuTrigger(page)).toBeVisible();
  dialog = await openPreferences(page);
  await expect(dialog.getByText("40%", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("switch", { name: "Optimize GA breakthroughs & target" }),
  ).toHaveAttribute("aria-checked", "true");
});

test("applies the Reduced Motion override across Studio, Welcome, sign-in, and Playtest playback", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, ownerFor(testInfo.project.name));
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-reduced-motion", "false");
  await openOrchard(page);

  let dialog = await openPreferences(page);
  await radio(dialog, "Motion", "Reduced").click();
  await expect(root).toHaveAttribute("data-motion-preference", "reduced");
  await expect(root).toHaveAttribute("data-reduced-motion", "true");
  await radio(dialog, "Motion", "Full").click();
  await expect(root).toHaveAttribute("data-reduced-motion", "false");
  await radio(dialog, "Motion", "System").click();
  await expect(root).toHaveAttribute("data-reduced-motion", "false");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(root).toHaveAttribute("data-reduced-motion", "true");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(root).toHaveAttribute("data-reduced-motion", "false");

  // Reduced snaps Playtest playback: the reel grid never drops.
  await radio(dialog, "Motion", "Reduced").click();
  await closePreferences(page);
  const playtest = await openPlaytest(page);
  const grid = playtest.getByRole("img", { name: /reel grid/u });
  const watchDropping = () =>
    grid.evaluate((element) => {
      const seen: string[] = [];
      new MutationObserver(() => {
        seen.push(element.getAttribute("data-dropping") ?? "");
      }).observe(element, { attributes: true });
      (window as unknown as { droppingSeen: string[] }).droppingSeen = seen;
    });
  const droppingSeen = () =>
    page.evaluate(
      () => (window as unknown as { droppingSeen: string[] }).droppingSeen,
    );
  await watchDropping();
  await playtest.getByRole("button", { name: /^Spin · /u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  expect(await droppingSeen()).not.toContain("true");

  dialog = await openPreferences(page);
  await radio(dialog, "Motion", "Full").click();
  await closePreferences(page);
  await watchDropping();
  await playtest.getByRole("button", { name: /^Spin · /u }).click();
  await expect(playtest.getByText(/Spin #2 settled/u)).toBeVisible({
    timeout: 20_000,
  });
  expect(await droppingSeen()).toContain("true");

  // Welcome / Showcase picks up the stored override.
  dialog = await openPreferences(page);
  await radio(dialog, "Motion", "Reduced").click();
  await closePreferences(page);
  await page.goto("/");
  await expect(welcomeLiveTourButton(page)).toBeVisible();
  await expect(root).toHaveAttribute("data-reduced-motion", "true");

  // Standalone /sign-in reads the same stored preference.
  const stored = await readStoredPreferences(page);
  expect(stored).not.toBeNull();
  const signedOut = await browser.newContext({
    baseURL: testInfo.project.use.baseURL ?? "",
    reducedMotion: "no-preference",
  });
  try {
    await signedOut.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [storageKey, stored ?? ""] as const,
    );
    const signInPage = await signedOut.newPage();
    await signInPage.goto("/sign-in");
    await expect(signInPage.getByLabel("Username")).toBeVisible();
    await expect(signInPage.locator("html")).toHaveAttribute(
      "data-motion-preference",
      "reduced",
    );
    await expect(signInPage.locator("html")).toHaveAttribute(
      "data-reduced-motion",
      "true",
    );
  } finally {
    await signedOut.close();
  }
});

test("keeps desktop layout width in sync between Preferences and the header toggle", async ({
  page,
}, testInfo) => {
  if (isPhoneViewport(page)) {
    // Phones never show the header toggle; Preferences explains the threshold
    // and still stores the choice for wider screens.
    await signIn(page, ownerFor(testInfo.project.name));
    await openOrchard(page);
    await expect(
      page.getByRole("button", { name: "Full-width layout" }),
    ).toHaveCount(0);
    let dialog = await openPreferences(page);
    await expect(dialog.getByText("Applies on screens ≥ 1260px")).toBeVisible();
    const phoneWide = radio(dialog, "Desktop layout width", "Full width");
    const phoneCentered = radio(dialog, "Desktop layout width", "Centered");
    await expect(phoneWide).toHaveAttribute("aria-checked", "true");
    await phoneCentered.click();
    await expect(phoneCentered).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(async () => {
        const raw = await readStoredPreferences(page);
        return raw === null
          ? null
          : (JSON.parse(raw) as { layoutWidth?: unknown }).layoutWidth;
      })
      .toBe("centered");

    await page.reload();
    await expect(gameMenuTrigger(page)).toBeVisible();
    dialog = await openPreferences(page);
    await expect(
      radio(dialog, "Desktop layout width", "Centered"),
    ).toHaveAttribute("aria-checked", "true");
    await radio(dialog, "Desktop layout width", "Full width").click();
    await expect(
      radio(dialog, "Desktop layout width", "Full width"),
    ).toHaveAttribute("aria-checked", "true");
    return;
  }

  await page.setViewportSize({ width: 1600, height: 900 });
  await signIn(page, ownerFor(testInfo.project.name));
  await openOrchard(page);

  let menu = await openDraftMenu(page);
  await expect(
    menu.getByRole("button", { name: /Layout:\s*full width/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await closeDraftMenu(page);

  const dialog = await openPreferences(page);
  const wide = radio(dialog, "Desktop layout width", "Full width");
  const centered = radio(dialog, "Desktop layout width", "Centered");
  await expect(wide).toHaveAttribute("aria-checked", "true");
  await centered.click();
  await closePreferences(page);

  menu = await openDraftMenu(page);
  const layoutToggle = menu.getByRole("button", {
    name: /Layout:\s*centered/u,
  });
  await expect(layoutToggle).toHaveAttribute("aria-pressed", "false");
  await layoutToggle.click();
  await expect(
    menu.getByRole("button", { name: /Layout:\s*full width/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await closeDraftMenu(page);

  await openPreferences(page);
  await expect(wide).toHaveAttribute("aria-checked", "true");
  await expect(centered).toHaveAttribute("aria-checked", "false");
});

test("formats Playtest and stage readouts in currency and high precision live while inputs stay exact", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, ownerFor(testInfo.project.name));
  await openOrchard(page);
  const playtest = await openPlaytest(page);
  const cabinet = playtest.locator(".pt-cabinet");
  const rail = page.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  const openSession = async () => {
    if (isPhoneViewport(page))
      await playtest
        .getByRole("button", { name: "Session", exact: true })
        .click();
    await expect(rail).toBeVisible();
  };
  const bandLabels = async () => {
    await openSession();
    const labels = await rail.locator(".pt-conv-col > span").allTextContents();
    await closePhonePanelSheet(page);
    return labels;
  };

  await expect(
    playtest.getByText("Ready · 1× wager per paid round"),
  ).toBeVisible();
  expect((await bandLabels())[0]).toBe("0×");

  // Idle cabinet switches to currency without a spin.
  let dialog = await openPreferences(page);
  await radio(dialog, "Payout units", "Currency").click();
  await dialog.getByRole("combobox", { name: "Currency" }).selectOption("EUR");
  const stake = dialog.getByRole("spinbutton", { name: "Base stake" });
  await stake.fill("2");
  await stake.blur();
  await closePreferences(page);
  await expect(
    playtest.getByText("Ready · €2.00 wager per paid round"),
  ).toBeVisible();
  await expect(
    playtest.getByRole("button", { name: /^Spin · €2\.00/u }),
  ).toBeVisible();
  const capReadout = playtest.locator(".pt-hud-meta");
  await expect(capReadout).toHaveText(/^Cap €[\d,]+\.\d{2}$/u);
  await expect(capReadout).not.toContainText("×");
  const euroBands = await bandLabels();
  expect(euroBands[0]).toBe("€0.00");
  expect(euroBands.at(-1)).toMatch(/^€[\d,]+\.\d{2}\+$/u);
  await openSession();
  await expect(
    rail.getByRole("combobox", { name: "Starting bankroll" }),
  ).toContainText("€200.00");

  await closePhonePanelSheet(page);
  // Settled cabinet re-formats live when precision changes.
  await playtest.getByRole("button", { name: /^Spin · /u }).click();
  await expect(
    playtest.getByText(/Spin #1 settled · Cost €2\.00/u),
  ).toBeVisible();
  dialog = await openPreferences(page);
  await radio(dialog, "Metric precision", "High (4 dec.)").click();
  await closePreferences(page);
  await expect(
    playtest.getByText(/Spin #1 settled · Cost €2\.0000/u),
  ).toBeVisible();
  await openSession();
  await expect(rail.locator(".pt-bankroll-card strong").first()).toHaveText(
    /^−?€[\d,]+\.\d{4}$/u,
  );
  await expect(rail.locator(".pt-kpi strong").first()).toHaveText(
    /^\d+\.\d{4}%$/u,
  );
  await closePhonePanelSheet(page);
  expect((await bandLabels())[0]).toBe("€0.0000");
  const outcomeAmount = cabinet.locator(".pt-outcome-amount");
  await expect(outcomeAmount).toHaveText(/^\+?€[\d,]+\.\d{4}$/u);
  await expect(outcomeAmount).not.toContainText("×");

  // With Currency (EUR) and High both active, Targets readouts follow the
  // display while its editable inputs keep their exact values.
  await playtestTrigger(page).click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Targets", exact: true })
    .click();
  const main = page.locator("main");
  await expect(main.getByText(/\d+\.\d{4}%/u).first()).toBeVisible();
  const payoutRows = main.getByRole("button", { name: / payout$/u });
  if ((await payoutRows.count()) === 0) {
    await main
      .locator('[data-tour^="targets-row-"][aria-expanded="false"]')
      .first()
      .click();
  }
  await expect(payoutRows.first()).toHaveAccessibleName(
    /^€[\d,]+\.\d{4} payout$/u,
  );
  await payoutRows.first().click();
  const chance = page.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await expect(chance).toBeVisible();
  const readInputs = () =>
    page
      .getByRole("textbox")
      .evaluateAll((inputs) =>
        inputs.map((input) => (input as HTMLInputElement).value),
      );
  const displayedInputs = await readInputs();
  expect(displayedInputs.length).toBeGreaterThan(0);
  for (const value of displayedInputs) {
    expect(value).not.toMatch(/[€$£¥×]/u);
  }

  // Reset restores defaults, clears storage, and leaves inputs untouched.
  await closePhonePanelSheet(page);
  dialog = await openPreferences(page);
  await dialog.getByRole("button", { name: "Reset to defaults" }).click();
  await closePreferences(page);
  expect(await readStoredPreferences(page)).toBeNull();
  await expect(main.getByText(/\d+\.\d{4}%/u)).toHaveCount(0);
  await expect(payoutRows.first()).toHaveAccessibleName(/^[\d.,]+× payout$/u);
  if (!(await chance.isVisible())) await payoutRows.first().click();
  await expect(chance).toBeVisible();
  expect(await readInputs()).toEqual(displayedInputs);
  await closePhonePanelSheet(page);

  // Returning to Playtest shows byte-identical default readouts.
  await openPlaytest(page);
  await expect(
    playtest.getByText(
      /^(Ready · 1× wager per paid round|Spin #1 settled · Cost 1×)$/u,
    ),
  ).toBeVisible();
  await expect(
    playtest.getByRole("button", { name: /^Spin · 1×/u }),
  ).toBeVisible();
  expect((await bandLabels())[0]).toBe("0×");
});

test("isolates Live Tour preference changes from localStorage and restores persisted preferences", async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(90_000);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, ownerFor(testInfo.project.name));

  // Persist a non-default preference before the tour.
  await openOrchard(page);
  let dialog = await openPreferences(page);
  await radio(dialog, "Metric precision", "High (4 dec.)").click();
  await closePreferences(page);
  const persisted = await readStoredPreferences(page);
  expect(persisted).toContain('"precision":"high"');
  await page.goto("/");
  await expect(welcomeLiveTourButton(page)).toBeVisible();

  await launchWelcomeLiveTour(page);
  const card = page.locator('[data-tour-card="active"]');
  await expect(card).toBeVisible();
  const pause = card.getByRole("button", { name: "Pause tour autoplay" });
  if (await pause.isVisible().catch(() => false)) await pause.click();

  const trigger = gameMenuTrigger(page);
  await expect(trigger).toBeVisible();
  await trigger.dispatchEvent("click");
  await page
    .getByRole("button", { name: "Preferences", exact: true })
    .dispatchEvent("click");
  dialog = preferencesDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Tour sandbox · session only")).toBeVisible();
  await expect(
    radio(dialog, "Metric precision", "High (4 dec.)"),
  ).toHaveAttribute("aria-checked", "true");
  if (isMobile) {
    await expect(
      dialog.getByRole("button", { name: "Close preferences" }),
    ).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
  }

  const master = dialog.getByRole("switch", { name: "Master sound" });
  await master.dispatchEvent("click");
  await expect(master).toHaveAttribute("aria-checked", "false");
  await radio(dialog, "Payout units", "Currency").dispatchEvent("click");
  await radio(dialog, "Metric precision", "Standard").dispatchEvent("click");
  expect(await readStoredPreferences(page)).toBe(persisted);

  if (isMobile) {
    await dialog
      .getByRole("button", { name: "Close preferences" })
      .dispatchEvent("click");
  } else {
    await closePreferences(page);
  }
  await expect(dialog).toBeHidden();
  expect(await readStoredPreferences(page)).toBe(persisted);

  await card.getByRole("button", { name: "End tour" }).click();
  await expect(page.locator('[data-tour-sandbox="true"]')).toHaveCount(0);
  expect(await readStoredPreferences(page)).toBe(persisted);

  await openOrchard(page);
  dialog = await openPreferences(page);
  await expect(
    dialog.getByRole("switch", { name: "Master sound" }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(
    radio(dialog, "Metric precision", "High (4 dec.)"),
  ).toHaveAttribute("aria-checked", "true");
  await expect(
    radio(dialog, "Payout units", "Multipliers (×)"),
  ).toHaveAttribute("aria-checked", "true");
});

/** Each check reads one view and says whether its two parts share a row. */
const wideViews: {
  stage: string;
  section: string;
  check: (page: Page, side: boolean) => Promise<void>;
}[] = [
  {
    stage: "Targets",
    section: "Payout mix",
    async check(page, side) {
      const mix = page.locator(".studio-payout-mix");
      const totals = await rect(mix.locator(":scope > .studio-payout-vitals"));
      const shape = await rect(mix.locator(".studio-payout-shape"));
      const feasibility = await rect(mix.locator(".studio-mix-feasibility"));
      const table = await rect(mix.locator(".studio-payout-panel"));
      expect(shape.x).toBeCloseTo(totals.x, 0);
      expect(table.right).toBeCloseTo(totals.right, 0);
      expect(feasibility.y).toBeGreaterThanOrEqual(shape.bottom);
      if (side) {
        expect(table.x).toBeGreaterThanOrEqual(shape.right);
        expect(table.y).toBeCloseTo(shape.y, 0);
        expect(shape.width).toBeGreaterThanOrEqual(308);
        expect(table.width).toBeLessThanOrEqual(1100.5);
      } else {
        expect(table.x).toBeCloseTo(shape.x, 0);
        expect(table.y).toBeGreaterThanOrEqual(feasibility.bottom);
      }
    },
  },
  {
    stage: "Game",
    section: "Symbols",
    async check(page, side) {
      const card = page.locator(".studio-symbol-catalog");
      const head = await rect(card.locator(".studio-symbol-catalog-header"));
      const table = await rect(card.locator(".studio-symbol-list"));
      const notes = await rect(card.locator(".studio-symbol-catalog-note"));
      expect(notes.x).toBeCloseTo(head.x, 0);
      if (side) {
        expect(table.x).toBeGreaterThanOrEqual(head.right - 0.5);
        expect(table.y).toBeCloseTo(head.y, 0);
        expect(notes.y).toBeCloseTo(head.bottom, 0);
        expect(notes.right).toBeCloseTo(head.right, 0);
        expect(head.width).toBeGreaterThanOrEqual(308);
        expect(table.width).toBeLessThanOrEqual(1100.5);
      } else {
        expect(table.y).toBeGreaterThanOrEqual(head.bottom - 0.5);
        expect(notes.y).toBeGreaterThanOrEqual(table.bottom - 0.5);
      }
    },
  },
  {
    stage: "Game",
    section: "Paytable",
    async check(page, side) {
      const whole = await rect(page.locator(".studio-paytable"));
      const panel = await rect(page.locator(".studio-pay-table-panel"));
      expect(panel.x).toBeCloseTo(whole.x, 0);
      expect(panel.width).toBeCloseTo(
        side ? Math.min(whole.width, 1100) : whole.width,
        0,
      );
    },
  },
  {
    stage: "Analyze",
    section: "Overview",
    async check(page, side) {
      const panels = page.locator(".analysis-overview-panels > section");
      const ranges = await rect(panels.nth(0));
      const totals = await rect(panels.nth(1));
      if (side) {
        expect(totals.x).toBeGreaterThanOrEqual(ranges.right);
        expect(totals.y).toBeCloseTo(ranges.y, 0);
        expect(totals.height).toBeCloseTo(ranges.height, 0);
        expect(ranges.width / totals.width).toBeCloseTo(5 / 6, 2);
      } else {
        expect(totals.x).toBeCloseTo(ranges.x, 0);
        expect(totals.y).toBeGreaterThanOrEqual(ranges.bottom);
      }
    },
  },
];

async function openWideView(
  page: Page,
  { stage, section }: { stage: string; section: string },
): Promise<void> {
  await openStage(page, stage);
  // Analyze can open with no run selected.
  if (stage === "Analyze")
    await page
      .getByRole("combobox", { name: "Run" })
      .selectOption({ index: 1 });
  await page
    .getByRole("button", { name: section, exact: true })
    .first()
    .click();
  await expectStageLoaded(page);
}

test("puts related panels side by side from 1600px in Full width only", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, ownerFor(testInfo.project.name));
  await searchStarter(page, "Quick start");

  if (isPhoneViewport(page)) {
    // Phones keep their stacked layout.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const view of wideViews) {
      await openWideView(page, view);
      await view.check(page, false);
      await expectNoPageScroll(page);
    }
    return;
  }

  // Full width is the default, without a stored preference.
  expect(await readStoredPreferences(page)).toBeNull();
  for (const view of wideViews) {
    await openWideView(page, view);
    for (const layout of ["full width", "centered"] as const) {
      await page.setViewportSize({ width: 1600, height: 900 });
      await setLayoutWidth(page, layout);
      for (const width of [1599, 1600, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const rail of [true, false]) {
          for (const inspector of [true, false]) {
            await setRail(page, rail);
            await setInspector(page, inspector);
            await test.step(`${view.section}, ${layout}, ${width}px, rail ${rail}, inspector ${inspector}`, async () => {
              await view.check(page, layout === "full width" && width >= 1600);
              await expectNoPageScroll(page);
            });
          }
        }
      }
      await setRail(page, true);
      await setInspector(page, true);
    }
  }
  // The saved preference keeps its format.
  expect(
    JSON.parse((await readStoredPreferences(page)) ?? "null"),
  ).toMatchObject({ layoutWidth: "centered" });
});
