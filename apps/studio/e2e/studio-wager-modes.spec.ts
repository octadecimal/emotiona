import {
  expect,
  test,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import {
  closePhonePanelSheet,
  confirmCandidatePayoutWarning,
  isPhoneViewport,
  utilityPanel,
  openStage,
  openUtilityPanel,
  playtestTrigger,
  redoDraft,
  saveDraft,
  undoDraft,
  expectMode,
  pickMode,
} from "./studio-panels";
import { openTargetShape } from "./targets-controls";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

const MICROS = 1_000_000n;

function ownerFor(projectName: string): string {
  return projectName === "desktop"
    ? "wager-modes-desktop"
    : "wager-modes-phone";
}

/** Sizes the viewport to the plan's two layouts and signs in. */
async function openStudio(page: Page, projectName: string): Promise<void> {
  await page.setViewportSize(
    isPhoneViewport(page)
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
  );
  await page.goto("/");
  await page.getByLabel("Username").fill(ownerFor(projectName));
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
}

async function assertPhoneTouchTargets(
  page: Page,
  controls: Locator,
): Promise<void> {
  if (!isPhoneViewport(page)) return;
  const sizes = await controls.evaluateAll((elements) =>
    elements.map((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { label: element.textContent?.trim() ?? "", width, height };
    }),
  );
  expect(sizes.length).toBeGreaterThan(0);
  for (const { label, width, height } of sizes) {
    expect(height, `${label} height`).toBeGreaterThanOrEqual(44);
    expect(width, `${label} width`).toBeGreaterThanOrEqual(44);
  }
}

async function openGameTab(
  page: Page,
  name: "features" | "reels",
): Promise<void> {
  await closePhonePanelSheet(page);
  await page.locator(`[data-tour="game-tab-${name}"]`).click();
}

const wagerPanel = (page: Page) =>
  page.getByRole("region", { name: "Wager modes", exact: true });
const wagerSwitcher = (page: Page) =>
  page.getByRole("group", { name: "Active wager mode" });
const mathHash = (page: Page) => page.getByLabel("Math hash");

async function readMathHash(page: Page): Promise<string> {
  await expect(mathHash(page)).toHaveText(/^[0-9a-f]{64}$/u);
  return (await mathHash(page).textContent()) ?? "";
}

async function selectWagerMode(page: Page, name: string): Promise<void> {
  const pill = wagerSwitcher(page).getByRole("button", { name, exact: true });
  await pill.click();
  await expect(pill).toHaveAttribute("aria-pressed", "true");
}

/** Orchard Free Spins plus Hold & Spin, left on Game → Features. */
async function startFeatureGame(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await openGameTab(page, "features");
  await page.getByRole("button", { name: "Enable Hold & Spin" }).click();
  await expect(
    page.getByRole("group", { name: "Feature flow" }).locator("[data-sibling]"),
  ).toHaveCount(2);
}

async function enableAllWagerModes(page: Page): Promise<void> {
  const panel = wagerPanel(page);
  for (const name of ["Ante Bet", "Buy Free Spins", "Buy Hold & Spin"]) {
    await panel.getByRole("switch", { name, exact: true }).check();
  }
  await expect(wagerSwitcher(page).getByRole("button")).toHaveText([
    "Base · 1×",
    "Ante Bet · 1.25×",
    "Buy Free Spins · 100×",
    "Buy Hold & Spin · 80×",
  ]);
}

async function expectAuthoredWagerModes(page: Page): Promise<void> {
  const panel = wagerPanel(page);
  for (const [name, cost] of [
    ["Ante Bet", "1.25×"],
    ["Buy Free Spins", "100×"],
    ["Buy Hold & Spin", "80×"],
  ] as const) {
    await expect(
      panel.getByRole("switch", { name, exact: true }),
    ).toBeChecked();
    await expect(
      panel
        .getByRole("group", { name: `${name} cost presets` })
        .getByRole("button", { name: cost, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
}

/** Stops per reel, from the reel headers ("Reel 1, 14 stops"). */
async function readStopCounts(page: Page): Promise<number[]> {
  const headers = page
    .getByRole("group", { name: "Reel bank" })
    .getByRole("button", { name: /^Reel \d+, \d+ stops/u });
  await expect(headers).toHaveCount(5);
  return headers.evaluateAll((elements) =>
    elements.map((element) =>
      Number(
        /, (\d+) stops/u.exec(element.getAttribute("aria-label") ?? "")?.[1],
      ),
    ),
  );
}

const reelStop = (page: Page, stop: number, symbol: string) =>
  page.getByRole("group", { name: "Reel bank" }).getByRole("button", {
    name: new RegExp(`^Reel 1, stop ${stop}, ${symbol}\\b`, "u"),
  });

test("authors Ante Bet and Buy Bonus, isolates Ante Bet reels, undoes and redoes edits, and reopens the saved draft", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  await openStudio(page, project);
  await startFeatureGame(page);

  const baseHash = await readMathHash(page);
  await openGameTab(page, "reels");
  await expectMode(page, "Base game");
  const baseCounts = await readStopCounts(page);
  await expect(reelStop(page, 1, "Cherry")).toBeVisible();
  await expect(reelStop(page, 2, "Lemon")).toBeVisible();

  // Ante Bet starts at 1.25×. Boosting adds one Star and one Bell per reel.
  await openGameTab(page, "features");
  await expect(wagerSwitcher(page)).toHaveCount(0);
  const panel = wagerPanel(page);
  // The switch stays beside its heading at every width.
  const heading = await panel
    .getByRole("heading", { name: "Ante Bet", exact: true })
    .boundingBox();
  const toggle = await panel
    .getByRole("switch", { name: "Ante Bet" })
    .boundingBox();
  if (!heading || !toggle) throw new Error("Ante Bet is not shown.");
  expect(toggle.x).toBeGreaterThan(heading.x + heading.width);
  expect(toggle.y).toBeLessThan(heading.y + heading.height + 16);
  await panel.getByRole("switch", { name: "Ante Bet" }).check();
  await panel.getByRole("button", { name: "Boost trigger symbol" }).click();
  await selectWagerMode(page, "Ante Bet · 1.25×");
  await expect(mathHash(page)).not.toHaveText(baseHash);
  const boostedHash = await readMathHash(page);

  await panel.getByRole("button", { name: "Edit Ante Reels ↗" }).click();
  await expectMode(page, "Ante Bet");
  await expect(
    page.getByRole("region", { name: "Ante Bet inheritance" }),
  ).toContainText("Overridden in Ante Bet");
  expect(await readStopCounts(page)).toEqual(
    baseCounts.map((count) => count + 2),
  );

  // A manual reel edit also stays in Ante Bet.
  await reelStop(page, 1, "Cherry").click();
  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector.getByRole("button", { name: "Swap this stop" }).click();
  await closePhonePanelSheet(page);
  await reelStop(page, 2, "Lemon").click();
  await closePhonePanelSheet(page);
  await expect(reelStop(page, 1, "Lemon")).toBeVisible();
  await expect(reelStop(page, 2, "Cherry")).toBeVisible();
  await pickMode(page, "Base game");
  await expect(reelStop(page, 1, "Cherry")).toBeVisible();
  await expect(reelStop(page, 2, "Lemon")).toBeVisible();
  expect(await readStopCounts(page)).toEqual(baseCounts);

  // Undo and redo move only the Ante Bet definition.
  await openGameTab(page, "features");
  await expect(mathHash(page)).not.toHaveText(boostedHash);
  const anteHash = await readMathHash(page);
  await undoDraft(page);
  await expect(mathHash(page)).toHaveText(boostedHash);
  await redoDraft(page);
  await expect(mathHash(page)).toHaveText(anteHash);
  await selectWagerMode(page, "Base · 1×");
  await expect(mathHash(page)).toHaveText(baseHash);

  // Each Buy Bonus toggle is one undoable step.
  await enableAllWagerModes(page);
  await expectAuthoredWagerModes(page);
  await assertNoHorizontalOverflow(page);
  await assertPhoneTouchTargets(page, wagerSwitcher(page).getByRole("button"));
  const buyFreeSpins = panel.getByRole("switch", {
    name: "Buy Free Spins",
  });
  const buyHoldSpin = panel.getByRole("switch", {
    name: "Buy Hold & Spin",
  });
  await undoDraft(page);
  await expect(buyHoldSpin).not.toBeChecked();
  await expect(buyFreeSpins).toBeChecked();
  await undoDraft(page);
  await expect(buyFreeSpins).not.toBeChecked();
  await expect(panel.getByRole("switch", { name: "Ante Bet" })).toBeChecked();
  await redoDraft(page);
  await redoDraft(page);
  await expectAuthoredWagerModes(page);

  const readHashes = async () => {
    const hashes: Record<string, string> = {};
    let previous = await readMathHash(page);
    for (const name of [
      "Ante Bet · 1.25×",
      "Buy Free Spins · 100×",
      "Buy Hold & Spin · 80×",
      "Base · 1×",
    ]) {
      await selectWagerMode(page, name);
      await expect(mathHash(page)).not.toHaveText(previous);
      previous = await readMathHash(page);
      hashes[name] = previous;
    }
    return hashes;
  };
  const authored = await readHashes();
  expect(authored["Base · 1×"]).toBe(baseHash);
  expect(authored["Ante Bet · 1.25×"]).toBe(anteHash);
  expect(new Set(Object.values(authored)).size).toBe(4);

  // Save, return to the Studio home, and reopen from Saved Games.
  const title = `Wager modes ${project} ${Date.now().toString(36)}`;
  await saveDraft(page, title);
  await page.goto("/");
  const saved = page.getByRole("region", { name: "Saved Lines drafts" });
  await saved.getByLabel("Search saved games").fill(title);
  await saved
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();

  await openGameTab(page, "features");
  await expectAuthoredWagerModes(page);
  expect(await readHashes()).toEqual(authored);
});

interface NaturalBatch {
  readonly rounds: readonly {
    readonly round: {
      readonly wager: string;
      readonly total: string;
      readonly events: readonly {
        readonly payload: {
          readonly kind: string;
          readonly wagerMode?: { readonly kind: string; readonly id: string };
        };
      }[];
    };
  }[];
}

interface SettledRound {
  readonly wager: bigint;
  readonly payout: bigint;
  readonly modeId: string | undefined;
}

function isNaturalPlaytest(response: Response): boolean {
  return (
    new URL(response.url()).pathname === "/api/studio/playtest/natural" &&
    response.request().method() === "POST"
  );
}

/** Independently formats millionths of the base wager the way the HUD does. */
function formatUnits(micros: bigint, signed = false): string {
  const absolute = micros < 0n ? -micros : micros;
  const decimals = (absolute % MICROS)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  const sign = micros < 0n ? "−" : signed && micros > 0n ? "+" : "";
  return `${sign}${absolute / MICROS}${decimals ? `.${decimals}` : ""}×`;
}

function formatPercent(numerator: bigint, denominator: bigint): string {
  return `${((Number(numerator) / Number(denominator)) * 100).toFixed(1)}%`;
}

test("plays Standard, Ante Bet, and both Buy Bonus rounds with exact bankroll, mixed RTP, and wager-aware Spin Inspector", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await openStudio(page, testInfo.project.name);
  await startFeatureGame(page);
  await wagerPanel(page).getByRole("switch", { name: "Ante Bet" }).check();
  await wagerPanel(page)
    .getByRole("button", { name: "Boost trigger symbol" })
    .click();
  await enableAllWagerModes(page);

  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await expect(
    playtest.getByRole("button", { name: /^Natural( draft)?$/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();

  const rail = page.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  const stat = (label: string) =>
    rail
      .locator(".pt-bk-stat, .pt-kpi")
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator("strong");
  const openSession = async () => {
    if (isPhoneViewport(page))
      await playtest
        .getByRole("button", { name: "Session", exact: true })
        .click();
  };
  await openSession();
  await rail.getByLabel("Starting bankroll").selectOption("500");
  const start = 500n * MICROS;
  await expect(stat("Bankroll")).toHaveText("500×");

  await closePhonePanelSheet(page);
  const deck = playtest.getByTestId("playtest-wager-deck");
  const ante = deck.getByTestId("playtest-ante-toggle");
  const buyFreeSpins = deck.getByTestId("playtest-buy-buy-free-spins");
  const buyHoldSpin = deck.getByTestId("playtest-buy-buy-hold-spin");
  await expect(ante).toHaveText("Ante · 1.25×");
  await expect(buyFreeSpins).toHaveText("Buy Free Spins · 100×");
  await expect(buyHoldSpin).toHaveText("Buy Hold & Spin · 80×");
  await assertPhoneTouchTargets(page, deck.getByRole("button"));
  await assertNoHorizontalOverflow(page);

  const settled: SettledRound[] = [];
  async function play(control: Locator, cost: string): Promise<void> {
    const answered = page.waitForResponse(isNaturalPlaytest);
    await control.click();
    const response = await answered;
    expect(response.ok(), await response.text()).toBe(true);
    const round = ((await response.json()) as NaturalBatch).rounds[0]?.round;
    if (!round) throw new Error("Expected one natural round.");
    settled.push({
      wager: BigInt(round.wager),
      payout: BigInt(round.total),
      modeId: round.events[0]?.payload.wagerMode?.id,
    });

    await expect(
      playtest.getByText(`Spin #${settled.length} settled · Cost ${cost}`),
    ).toBeVisible();
    const wagered = settled.reduce((sum, item) => sum + item.wager, 0n);
    const paid = settled.reduce((sum, item) => sum + item.payout, 0n);
    await openSession();
    await expect(stat("Bankroll")).toHaveText(
      formatUnits(start - wagered + paid),
    );
    await expect(stat("Net")).toHaveText(formatUnits(paid - wagered, true));
    await expect(stat("Spins")).toHaveText(String(settled.length));
    await expect(stat("Realized RTP")).toHaveText(formatPercent(paid, wagered));
    await closePhonePanelSheet(page);
  }

  await play(playtest.getByRole("button", { name: /^Spin · 1×/u }), "1×");
  await ante.click();
  await expect(ante).toHaveAttribute("aria-pressed", "true");
  await play(
    playtest.getByRole("button", { name: /^Spin · 1\.25×/u }),
    "1.25×",
  );
  await play(buyFreeSpins, "100×");
  await play(buyHoldSpin, "80×");
  // A purchase leaves the Ante Bet toggle alone; switching it off returns to 1×.
  await expect(ante).toHaveAttribute("aria-pressed", "true");
  await ante.click();
  await play(playtest.getByRole("button", { name: /^Spin · 1×/u }), "1×");

  expect(settled.map(({ wager, modeId }) => ({ wager, modeId }))).toEqual([
    { wager: 1_000_000n, modeId: undefined },
    { wager: 1_250_000n, modeId: "ante-bet" },
    { wager: 100_000_000n, modeId: "buy-free-spins" },
    { wager: 80_000_000n, modeId: "buy-hold-spin" },
    { wager: 1_000_000n, modeId: undefined },
  ]);
  await openSession();
  await rail.getByText("Session details").click();
  await expect(rail.getByText("Staked 183.25×")).toBeVisible();
  await assertNoHorizontalOverflow(page);

  // Spin Inspector names the wager mode and normalizes each return by its cost.
  const ribbon = rail.getByLabel("Recent spins");
  for (const [index, name, cost] of [
    [1, "Ante Bet", "1.25×"],
    [2, "Buy Free Spins", "100×"],
    [3, "Buy Hold & Spin", "80×"],
  ] as const) {
    const round = settled[index];
    if (!round) throw new Error(`Expected settled round ${index + 1}.`);
    await ribbon
      .getByRole("button", {
        name: new RegExp(`^Inspect spin #${index + 1}\\b`),
      })
      .click();
    const inspected = rail.getByRole("region", {
      name: `Spin ${index + 1} event inspector`,
    });
    await expect(inspected.getByText(`${name} · ${cost}`)).toBeVisible();
    await expect(stat(name)).toHaveText(cost);
    await expect(stat("Credited total")).toHaveText(formatUnits(round.payout));
    await expect(stat("Net delta")).toHaveText(
      formatUnits(round.payout - round.wager, true),
    );
    const onCost = Number(round.payout) / Number(round.wager);
    await expect(stat("Return on cost")).toHaveText(
      `${Number(onCost.toFixed(2))}× cost`,
    );
    await assertNoHorizontalOverflow(page);
    await rail.getByRole("button", { name: "← Back to live session" }).click();
  }
});

async function openGenerateRunRail(page: Page): Promise<void> {
  if (isPhoneViewport(page)) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  } else {
    await page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Run", exact: true })
      .click();
  }
  await expect(
    page.getByRole("group", { name: "Budget preset" }),
  ).toBeVisible();
}

/** Orchard Lines keeps a 5,000× cap, so a 100× buy gets cost-scaled targets. */
async function startBuyFreeSpinsGame(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await openGameTab(page, "features");
  await page
    .getByRole("button", { name: "Enable Free Spins", exact: true })
    .click();
  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector
    .getByRole("radiogroup", { name: "Free spins awarded presets" })
    .getByRole("radio", { name: "10", exact: true })
    .click();
  await closePhonePanelSheet(page);
  for (const name of ["Ante Bet", "Buy Free Spins"]) {
    await wagerPanel(page).getByRole("switch", { name, exact: true }).check();
  }
}

interface FeasibilityReport {
  readonly planHash: string | null;
  readonly identity: { readonly mathHash: string };
  readonly assessment: { readonly blockers: readonly unknown[] };
}

/** Runs the real service and returns the accepted plan and math hashes. */
async function checkFeasibility(page: Page) {
  const answered = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/studio/lines-feasibility",
  );
  await page.getByRole("button", { name: "Check feasibility" }).click();
  const response = await answered;
  expect(response.ok(), await response.text()).toBe(true);
  const report = (await response.json()) as FeasibilityReport;
  expect(report.assessment.blockers).toEqual([]);
  expect(report.planHash).toMatch(/^[0-9a-f]{64}$/u);
  const details = page.getByRole("button", { name: "Details", exact: true });
  if ((await details.getAttribute("aria-expanded")) === "false") {
    await details.click();
  }
  await expect(
    page.getByText("Exact allocation ready for discovery."),
  ).toBeVisible();
  return { plan: report.planHash, math: report.identity.mathHash };
}

test("scales Targets to each wager cost and applies a discovered Buy Free Spins price", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await openStudio(page, testInfo.project.name);
  await startBuyFreeSpinsGame(page);
  await openStage(page, "Targets");
  let checks = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/studio/lines-feasibility")) checks += 1;
  });
  const feedback = page
    .locator(".studio-mix-feedback")
    .filter({ hasText: /targets for this wager mode/u });
  const totals = page.locator('dl[aria-label="Planned totals"]');
  const mix = page.locator('[data-tour="targets-table"]');

  await expect(feedback).toHaveCount(0);
  await expect(mix).toContainText("Below 1×");
  const baseMix = await mix.innerText();
  const baseTotals = await totals.innerText();
  const base = await checkFeasibility(page);

  // Default targets keep 96% RTP and scale their payout brackets to the cost.
  const hashes = [base];
  for (const [name, brackets] of [
    ["Ante Bet · 1.25×", ["Below 1.25×", "125× to 5000×"]],
    ["Buy Free Spins · 100×", ["Below 25×", "1000× to 5000×"]],
  ] as const) {
    await selectWagerMode(page, name);
    await expect(feedback).toContainText(
      `${name} — Using cost-scaled default targets`,
    );
    await expect(totals).toContainText("96%");
    for (const bracket of brackets) await expect(mix).toContainText(bracket);
    hashes.push(await checkFeasibility(page));
    await assertNoHorizontalOverflow(page);
    await assertPhoneTouchTargets(
      page,
      wagerSwitcher(page).getByRole("button"),
    );
  }
  expect(new Set(hashes.map(({ plan }) => plan)).size).toBe(3);
  expect(new Set(hashes.map(({ math }) => math)).size).toBe(3);

  // An edit on Buy Free Spins becomes its own targets and leaves Base alone.
  const shape = await openTargetShape(page);
  await shape.getByRole("button", { name: /^High/u }).click();
  await closePhonePanelSheet(page);
  await expect(feedback).toContainText("Editing dedicated targets");
  const buyTotals = await totals.innerText();
  await selectWagerMode(page, "Base · 1×");
  await expect(feedback).toHaveCount(0);
  await expect(mix).toContainText("Below 1×");
  expect(await mix.innerText()).toBe(baseMix);
  expect(await totals.innerText()).toBe(baseTotals);
  expect(await checkFeasibility(page)).toEqual(base);
  // Wager mode switches and edits never send a check of their own.
  expect(checks).toBe(4);
  await selectWagerMode(page, "Buy Free Spins · 100×");
  await expect(feedback).toContainText("Editing dedicated targets");
  expect(await totals.innerText()).toBe(buyTotals);
  // Each mode switch is also an undo step, so the edit is the third one back.
  await undoDraft(page);
  await undoDraft(page);
  await undoDraft(page);
  await expect(feedback).toContainText("Using cost-scaled default targets");

  // 100× overprices this bonus, so the search should settle well below it.
  await openStage(page, "Optimize");
  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  await page.getByRole("button", { name: "Price discovery only" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Wager cost", exact: true }),
  ).toBeChecked();
  const minimum = page.getByLabel("Wager cost min");
  await minimum.fill("2");
  await minimum.blur();
  await page.getByRole("radio", { name: /Quick/u }).click();
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();
  await expect(page.locator(".opt-cmd-phase")).toHaveText(
    /Verified|Best in scope/u,
    { timeout: 90_000 },
  );
  await assertNoHorizontalOverflow(page);
  await page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first()
    .click();
  const changes = page.getByRole("region", { name: "Candidate changes" });
  await expect(changes).toContainText("Showing 1 of 1.");
  const edit = changes.locator(".opt-diff-row");
  await expect(edit).toHaveCount(1);
  await expect(edit).toContainText("Buy Free Spins cost");
  const price = /100×\s*→\s*(\d+)×/u.exec(await edit.innerText())?.[1];
  expect(Number(price)).toBeGreaterThan(2);
  expect(Number(price)).toBeLessThan(100);

  const apply = page.getByRole("button", {
    name: "Apply Champion A",
    exact: true,
  });
  await expect(apply).toBeVisible();
  await apply.click();
  await confirmCandidatePayoutWarning(page);
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: "Continue to Generate", exact: true }),
  ).toBeEnabled();
  const prices = wagerSwitcher(page).getByRole("button");
  await expect(prices).toHaveText([
    "Base · 1×",
    "Ante Bet · 1.25×",
    `Buy Free Spins · ${price}×`,
  ]);
  await openStage(page, "Targets");
  await expect(feedback).toContainText(
    `Buy Free Spins · ${price}× — Using cost-scaled default targets`,
  );
  await expect(totals).toContainText("96%");
  await checkFeasibility(page);
  await undoDraft(page);
  await expect(prices.last()).toHaveText("Buy Free Spins · 100×");
  await redoDraft(page);
  await expect(prices.last()).toHaveText(`Buy Free Spins · ${price}×`);
});

test("carries Buy Free Spins from Preview Generate through Analyze, Export, and the PAR sheet", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await openStudio(page, testInfo.project.name);
  await startBuyFreeSpinsGame(page);
  await selectWagerMode(page, "Buy Free Spins · 100×");

  await openStage(page, "Generate");
  await openGenerateRunRail(page);
  await page.locator('button.generation-p-card[aria-label="Preview"]').click();
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(202);
  const { id } = (await response.json()) as { id: string };
  await closePhonePanelSheet(page);
  const result = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${id}"] button`)
    .first();
  await expect(result).toBeVisible({ timeout: 60_000 });
  if ((await result.getAttribute("aria-pressed")) !== "true") {
    await result.click();
  }
  await expect(result).toHaveAttribute("aria-pressed", "true");
  await expect(
    page
      .getByRole("region", { name: "Live search" })
      .getByText("100× Buy Free Spins", { exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page);

  // Analyze groups payouts and measures returns by the 100× cost.
  await openStage(page, "Analyze");
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(
    analyze.getByText("100× Buy Free Spins", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Run", exact: true }),
  ).toHaveValue(id);
  for (const range of ["<1× cost", "1–5× cost", "100×+ cost"]) {
    await expect(
      analyze.getByRole("button", { name: `Payout range ${range}` }),
    ).toBeVisible();
  }
  await expect(
    analyze.getByRole("rowheader", { name: "Profit (over 100×)", exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page);

  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name: "Sessions" })
    .click();
  const sessions = analyze.getByRole("region", { name: "Sessions" });
  await expect(sessions.getByText("100× a round")).toBeVisible();
  await sessions.getByLabel("Rounds per session").selectOption("10");
  const sampled = page.waitForResponse(
    (answer) =>
      new URL(answer.url()).pathname === `/api/generation/jobs/${id}/sample`,
  );
  await page.getByRole("button", { name: "Run sample", exact: true }).click();
  const answer = await sampled;
  expect(answer.ok(), await answer.text()).toBe(true);
  const { draws } = (await answer.json()) as {
    draws: readonly { readonly payout: string }[];
  };
  expect(draws).toHaveLength(1_000);
  const paid = draws.reduce((sum, { payout }) => sum + BigInt(payout), 0n);
  const realized = Number(paid) / (draws.length * 100 * Number(MICROS));
  const realizedPercent = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  }).format(realized * 100);
  await expect(
    sessions.getByText(`${realizedPercent}%`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    sessions.getByText("Included a 10,000×+ award", { exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page);

  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name: "Convergence" })
    .click();
  const convergence = analyze.getByRole("region", { name: "Convergence" });
  await convergence.getByLabel("Maximum sample size").selectOption("1000");
  await page.getByRole("button", { name: "Run sample", exact: true }).click();
  const checkpoints = convergence.getByRole("table", {
    name: "Convergence checkpoints",
  });
  await expect(checkpoints.locator("thead")).toContainText("10,000×+ awards");
  await checkpoints.getByRole("button", { name: /^1,000 rounds/u }).click();
  await expect(
    utilityPanel(page, "Convergence").getByText("Awards of 10,000× or more", {
      exact: true,
    }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  // The package and PAR sheet both record the purchase.
  await openStage(page, "Export");
  const exportView = page.getByRole("region", { name: "Export", exact: true });
  await expect(
    exportView
      .locator('[data-tour="export-readiness-card"]')
      .getByText("100× Buy Free Spins", { exact: true }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page
    .getByRole("navigation", { name: "Export views", exact: true })
    .getByRole("button", { name: "Package", exact: true })
    .click();
  await exportView
    .getByRole("group", { name: "Package files" })
    .getByRole("button", { name: /manifest\.json/u })
    .click();
  const manifest = isPhoneViewport(page)
    ? page.getByRole("dialog", { name: "Export settings" }).locator("pre")
    : exportView.locator("pre");
  await expect(manifest).toContainText('"alternate-wager"');
  await expect(manifest).toContainText('"wager": "100000000"');
  await assertNoHorizontalOverflow(page);
  await closePhonePanelSheet(page);

  const delivered = page.waitForResponse(
    (sheet) =>
      new URL(sheet.url()).pathname === `/api/generation/jobs/${id}/par-sheet`,
  );
  await page
    .getByRole("navigation", { name: "Export views" })
    .getByRole("button", { name: "PAR sheet", exact: true })
    .click();
  const sheet = (await (await delivered).json()) as { metadata: unknown };
  expect(sheet.metadata).toMatchObject({
    wager: "100000000",
    wagerMultiple: "100×",
    wagerMode: {
      kind: "buy-bonus",
      id: "buy-free-spins",
      cost: "100000000",
      featureModeId: "free-spins",
    },
    requiredEventCapabilities: expect.arrayContaining(["alternate-wager"]),
  });
  const workspace = page.getByTestId("par-sheet-workspace");
  await expect(
    workspace.getByText("100× Buy Free Spins", { exact: true }),
  ).toBeVisible();
  await expect(workspace.getByText(/· Wager 100× ·/u)).toBeVisible();
  await assertNoHorizontalOverflow(page);
});
