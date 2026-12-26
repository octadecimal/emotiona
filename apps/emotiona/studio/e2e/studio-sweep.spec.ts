import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { classicWinRules } from "../src/round-contract/win-rules";
import { decodeLinesDraft } from "../src/model/lines-draft";
import { orchardLines } from "../src/model/lines-starter";
import { encodeEditor, revisionDefinition } from "../src/games/revision-client";
import { fraction } from "../src/round-contract/allocation-fraction";
import { share } from "../src/model/live-mix-starter";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  isPhoneViewport,
  openSavedHistory,
  openUtilityPanel,
  redoDraft,
  selectSweepSetting,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import { expectCappedRows } from "./wide-layout";

test.use({ storageState: { cookies: [], origins: [] } });

const fixture = decodeLinesDraft({
  ...orchardLines,
  symbols: orchardLines.symbols.filter(({ id }) =>
    ["cherry", "lemon"].includes(id),
  ),
  strips: Array.from({ length: 5 }, () => ["cherry", "lemon"]),
  lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
  awards: [
    { symbolId: "cherry", count: 3, multiplier: "0.1" },
    { symbolId: "cherry", count: 4, multiplier: "0.5" },
    { symbolId: "cherry", count: 5, multiplier: "2" },
    { symbolId: "lemon", count: 5, multiplier: "3" },
  ],
  paytable: {
    increment: "0.1",
    rules: [{ symbolId: "cherry", count: 3, policy: "Locked" }],
  },
  targets: {
    roundTargets: [
      {
        label: "Feature visit rate",
        constraints: [
          { metric: "visits", relation: ">=", value: fraction(1n, 10n) },
        ],
      },
    ],
    cap: 3_000_000n,
    zero: { share: share(fraction(65n, 100n), "locked") },
    ranges: [
      {
        lower: 1n,
        upper: 3_000_000n,
        share: share(fraction(35n, 100n)),
        exacts: [
          { payout: 2_000_000n, share: share(fraction(9n, 35n)) },
          { payout: 3_000_000n, share: share(fraction(26n, 35n)) },
        ],
        remainder: { share: share(fraction(0n)) },
      },
    ],
  },
});

const evaluator8Strip = [
  "cherry",
  "lemon",
  "cherry",
  "lemon",
  "cherry",
  "lemon",
  "star",
  "cherry",
] as const;

const evaluator8Fixture = decodeLinesDraft({
  ...orchardLines,
  symbols: orchardLines.symbols.filter(({ id }) =>
    ["cherry", "lemon", "star"].includes(id),
  ),
  strips: Array.from({ length: 5 }, () => [...evaluator8Strip]),
  lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
  awards: [
    { symbolId: "cherry", count: 3, multiplier: "0.5" },
    { symbolId: "cherry", count: 4, multiplier: "1" },
    { symbolId: "cherry", count: 5, multiplier: "2" },
    { symbolId: "lemon", count: 3, multiplier: "0.5" },
    { symbolId: "lemon", count: 4, multiplier: "1.5" },
    { symbolId: "lemon", count: 5, multiplier: "3" },
    { symbolId: "star", count: 3, multiplier: "1" },
    { symbolId: "star", count: 4, multiplier: "2" },
    { symbolId: "star", count: 5, multiplier: "5" },
  ],
  winRules: {
    ...classicWinRules,
    rules: [
      ...classicWinRules.rules,
      {
        id: "star-scatter",
        kind: "scatter",
        direction: "left-to-right",
        minimum: 3,
        priority: 1,
        exclusive: false,
        overlap: false,
        within: "highest",
        symbols: ["star"],
        awards: [
          { count: 3, amount: "1000000" },
          { count: 4, amount: "3000000" },
        ],
      },
    ],
  },
  gridEffects: {
    repeat: "cascade",
    limit: 2,
    refill: [
      ["cherry", 3],
      ["lemon", 2],
      ["star", 1],
    ],
    actions: [],
  },
  freeSpins: {
    modeId: "free-spins",
    symbolId: "star",
    entryThreshold: 3,
    retriggerThreshold: 15,
    initialSpins: 1,
    retriggerSpins: 1,
    initialMultiplier: 1,
    multiplierIncrement: 0,
  },
  targets: {
    cap: 50_000_000n,
    zero: { share: share(fraction(60n, 100n), "locked") },
    ranges: [
      {
        lower: 1n,
        upper: 50_000_000n,
        share: share(fraction(40n, 100n)),
        exacts: [
          { payout: 500_000n, share: share(fraction(1n, 2n)) },
          { payout: 1_000_000n, share: share(fraction(1n, 2n)) },
        ],
        remainder: { share: share(fraction(0n)) },
      },
    ],
  },
});

interface HistoryRunWire {
  id: string;
  state: string;
  provenance: {
    sweep: {
      studyId: string;
      sourceMathHash: string;
      parameterKind: string;
      parameterKey: string;
      parameterLabel: string;
      modeId: string;
      point: number;
      pointCount: number;
      centerPoint: number;
      valueLabel: string;
      payoutOnly?: boolean;
    } | null;
  };
}

async function operation(page: Page, operation: object) {
  const response = await page.request.get("/api/games");
  const account = (await response.json()) as { context: string };
  const result = await page.request.post("/api/games", {
    headers: { Origin: new URL(page.url()).origin },
    data: { context: account.context, version: 1, operation },
  });
  expect(result.ok(), await result.text()).toBeTruthy();
  return (await result.json()) as {
    gameId: string;
    revisionId?: string;
    definition?: string;
    editor?: string;
  };
}

async function signIn(page: Page, owner: string) {
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
}

async function assertPhoneSweepResponsive(page: Page, sweep: Locator) {
  if (!isPhoneViewport(page)) return;
  const original = page.viewportSize();
  try {
    for (const width of [320, 390] as const) {
      await page.setViewportSize({
        width,
        height: width === 320 ? 640 : 844,
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(
        overflow,
        `expected zero horizontal overflow at ${width}px`,
      ).toBeLessThanOrEqual(width);

      const table = sweep.getByRole("table", {
        name: "Sensitivity comparison",
      });
      const rowBounds = await table.locator("tbody tr").evaluateAll((rows) =>
        rows.map((row) => {
          const { left, right } = row.getBoundingClientRect();
          return { left, right };
        }),
      );
      expect(rowBounds.length).toBeGreaterThan(0);
      for (const { left, right } of rowBounds) {
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(width);
      }

      const undersized = await sweep.evaluate((root) => {
        const selectors = [
          "button",
          "select",
          'input:not([type="checkbox"])',
          ".experiment-checkbox",
          "summary",
        ].join(", ");
        const issues: string[] = [];
        for (const element of root.querySelectorAll(selectors)) {
          const style = getComputedStyle(element);
          if (style.display === "none" || style.visibility === "hidden")
            continue;
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.height < 44) {
            const label =
              element.getAttribute("aria-label") ??
              element.textContent?.trim().replace(/\s+/gu, " ").slice(0, 40) ??
              element.tagName;
            issues.push(
              `${element.tagName.toLowerCase()}[${label}]=${rect.height.toFixed(1)}px`,
            );
          }
        }
        return issues;
      });
      expect(undersized, `expected >=44px touch targets at ${width}px`).toEqual(
        [],
      );
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
}

async function openSweepSetup(page: Page, sweep: Locator) {
  if (isPhoneViewport(page)) {
    await sweep.getByRole("button", { name: "Edit", exact: true }).click();
    return;
  }
  const edit = sweep.getByRole("button", { name: "Edit setup", exact: true });
  if (!(await edit.isVisible())) {
    await sweep.getByText("Sweep evidence", { exact: true }).click();
  }
  await edit.click();
}

test("sweeps 5-point paytable grids with deduplication, inspection, reproduction, undo, cancellation and history provenance", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await signIn(page, owner);

  const fixtureTitle = `Sweep fixture ${randomUUID().slice(0, 8)}`;
  const { gameId } = await operation(page, {
    type: "create",
    title: fixtureTitle,
    visibility: "private",
    operationId: randomUUID(),
  });
  await operation(page, {
    type: "saveVersionedDraft",
    gameId,
    operationId: randomUUID(),
    expectedDraftVersion: 0,
    definition: await revisionDefinition(fixture),
    editor: encodeEditor(fixture),
  });
  const readSource = () => operation(page, { type: "versionedDraft", gameId });
  const source = await readSource();
  const { revisionId } = await operation(page, {
    type: "nameRevision",
    gameId,
    operationId: randomUUID(),
    expectedDraftVersion: 1,
    name: "Before sweep",
  });
  expect(revisionId).toBeTruthy();
  const readRevision = () =>
    operation(page, { type: "revision", gameId, revisionId });
  const named = await readRevision();
  await page.reload();
  await page
    .getByRole("button", { name: `Open ${fixtureTitle}`, exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Analyze" })
    .click();
  const nav = page.getByRole("navigation", { name: "Analysis views" });
  await nav.getByRole("button", { name: "Parameter sweep" }).click();
  const sweep = page.getByRole("region", { name: "Parameter Sweep" });
  await expect(
    page.getByRole("heading", { name: "Parameter sweep", level: 1 }),
  ).toBeVisible();
  const exploration = page.getByText("Exploration only", { exact: true });
  await expect(exploration).toBeVisible();
  await expect(exploration).not.toHaveClass(/ui-chip-good/u);
  await expect(
    page.getByText(
      "One parameter varies; the plan and seed stream stay fixed.",
      { exact: true },
    ),
  ).toBeVisible();
  if (!isPhoneViewport(page)) {
    const original = page.viewportSize();
    await page.setViewportSize({ width: 1100, height: 800 });
    const rail = page.locator(".studio-shell-rail");
    const railBox = await rail.boundingBox();
    const navBox = await nav.boundingBox();
    const sweepBox = await sweep.boundingBox();
    expect(railBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(sweepBox).not.toBeNull();
    expect(Math.round(railBox!.width)).toBe(216);
    expect(navBox!.width).toBeGreaterThanOrEqual(170);
    expect(navBox!.width).toBeLessThanOrEqual(216);
    expect(sweepBox!.x).toBeGreaterThanOrEqual(railBox!.x + railBox!.width);
    expect(sweepBox!.width).toBeGreaterThan(450);
    const headerBox = await page.locator(".studio-shell-shead").boundingBox();
    expect(headerBox).not.toBeNull();
    expect(Math.abs(sweepBox!.x - (headerBox!.x + 24))).toBeLessThanOrEqual(4);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(1100);
    if (original) await page.setViewportSize(original);
  }
  const parameter = sweep.getByRole("combobox", {
    name: "Parameter",
    exact: true,
  });
  await expect(
    parameter.getByRole("option", { name: "Cherry · 3 matches" }),
  ).toHaveCount(0);
  await parameter.selectOption({ label: "Cherry · 4 matches" });
  const points = sweep.getByRole("group", { name: "Points", exact: true });
  const lowerInput = sweep.getByLabel(/Lower bound/u);
  const upperInput = sweep.getByLabel(/Upper bound/u);
  const consent = sweep.getByRole("checkbox", {
    name: "Sweep payout targets only for this draft revision",
  });
  const runSweep = page.getByRole("button", { name: "Run sweep", exact: true });

  await expect(consent).not.toBeChecked();
  await expect(runSweep).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Run sweep", exact: true }),
  ).toBeDisabled();
  await consent.check();

  // Bounds with fewer distinct multiples than requested show the deduplication notice.
  await points.getByRole("button", { name: "9", exact: true }).click();
  await selectSweepSetting(page, sweep, "Seeds per point", "64");
  await lowerInput.fill("0.4");
  await upperInput.fill("0.6");
  await expect(
    sweep.getByRole("list", { name: "Sweep values" }).locator("li > span"),
  ).toHaveText(["0.4×", "0.5×", "0.6×"]);
  await expect(
    sweep.getByText("Requested 9 points; bounds yield 3 distinct values."),
  ).toBeVisible();
  await expect(
    sweep.getByText(/192 search seeds across 3 jobs/u),
  ).toBeVisible();

  // Run a full 5-point sweep across 0.3x..0.7x.
  await points.getByRole("button", { name: "5", exact: true }).click();
  await selectSweepSetting(page, sweep, "Seeds per point", "256");
  await lowerInput.fill("0.3");
  await upperInput.fill("0.7");
  await expect(
    sweep.getByRole("list", { name: "Sweep values" }).locator("li > span"),
  ).toHaveText(["0.3×", "0.4×", "0.5×", "0.6×", "0.7×"]);
  await expect(
    sweep.getByText(/1,280 search seeds across 5 jobs/u),
  ).toBeVisible();
  await expect(sweep.getByText(/bounds yield/u)).toHaveCount(0);

  await page.getByRole("button", { name: "Run sweep", exact: true }).click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 30_000 },
  );
  const chart = sweep.getByRole("group", {
    name: "Natural RTP (exact) by value",
  });
  await expect(chart).toBeVisible();
  await expect(chart.getByRole("button")).toHaveCount(5);

  // Inspect Lower point by clicking directly on the interactive chart dot.
  await chart.getByRole("button").first().click();
  const inspector = utilityPanel(page, "Parameter Sweep");
  await expect(
    inspector.getByRole("heading", {
      name: "Cherry · 4 matches = 0.3×",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    inspector.getByText("Point 1 of 5 · currently 0.5×"),
  ).toBeVisible();
  await expect(inspector.getByText("−0.6 pts")).toBeVisible();
  await closePhonePanelSheet(page);

  const upperPoint = chart.getByRole("button", {
    name: "Inspect 0.7×",
    exact: true,
  });
  await upperPoint.focus();
  await upperPoint.press("Enter");
  await expect(
    inspector.getByRole("heading", { name: "Cherry · 4 matches = 0.7×" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(upperPoint).toHaveAttribute("aria-pressed", "true");

  // Inspect Point 4 via the Sensitivity comparison table and verify right-rail deltas.
  const table = sweep.getByRole("table", { name: "Sensitivity comparison" });
  await expect(table.locator("tbody tr")).toHaveCount(5);
  await expectCappedRows(page, sweep.locator(".sweep-point-rows"));
  const point4Btn = table.getByRole("button", {
    name: "Point 4 0.6×",
    exact: true,
  });
  await point4Btn.click();
  await expect(
    inspector.getByRole("heading", {
      name: "Cherry · 4 matches = 0.6×",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    inspector.getByText("Point 4 of 5 · currently 0.5×"),
  ).toBeVisible();
  await expect(inspector.getByText("+0.3 pts")).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(point4Btn).toHaveAttribute("aria-pressed", "true");

  await sweep.getByText("Sweep evidence", { exact: true }).click();
  for (const [name, rtp] of [
    ["Lower", "17.1875%"],
    ["Point 2", "17.5%"],
    ["Center", "17.8125%"],
    ["Point 4", "18.125%"],
    ["Upper", "18.4375%"],
  ] as const) {
    const point = sweep.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: new RegExp(`^${name} ·`, "u") }),
    });
    await expect(point.getByRole("status")).toContainText("succeeded");
    await expect(point.getByText(rtp, { exact: true })).toBeVisible();
  }

  // Expand Point provenance before checking phone overflow and touch targets.
  await sweep.getByText("Point provenance").first().click();
  await assertPhoneSweepResponsive(page, sweep);

  async function openReproduce() {
    await openUtilityPanel(page, "Inspector");
    await inspector.getByRole("button", { name: "Sweep", exact: true }).click();
    return inspector.getByRole("button", {
      name: "Reproduce 0.5×",
      exact: true,
    });
  }
  await (await openReproduce()).click();
  await closePhonePanelSheet(page);
  await expect(
    sweep.getByText("Center reproduced. Both artifact digests match."),
  ).toBeVisible();
  const overviewBtn = nav.getByRole("button", { name: "Overview" });
  await expect(overviewBtn).toHaveAttribute("aria-disabled", "true");
  await expect(overviewBtn).toHaveAccessibleDescription(
    /Generate or select a result first/u,
  );
  const compareBtn = nav.getByRole("button", { name: "Compare runs" });
  await compareBtn.click();
  await expect(compareBtn).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { level: 1, name: "Compare runs" }),
  ).toBeVisible();
  await expect(exploration).toHaveCount(0);
  await nav.getByRole("button", { name: "Parameter sweep" }).click();
  await expect(
    sweep.getByRole("heading", { name: "Center reproduction · 0.5×" }),
  ).toBeVisible();
  expect(await readSource()).toEqual(source);

  await table.getByRole("button", { name: "Center 0.5×", exact: true }).click();
  await expect(
    inspector.getByText("This point is the current value."),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: "Current value", exact: true }),
  ).toBeDisabled();
  await table.getByRole("button", { name: "Upper 0.7×", exact: true }).click();
  await closePhonePanelSheet(page);
  const adopt = page.getByRole("button", { name: "Adopt 0.7×", exact: true });
  await adopt.click();
  const readEditor = async () => (await readSource()).editor;
  const adopted = encodeEditor({
    ...fixture,
    awards: fixture.awards.map((award) =>
      award.symbolId === "cherry" && award.count === 4
        ? { ...award, multiplier: "0.7" }
        : award,
    ),
  });
  await expect.poll(readEditor).toBe(adopted);
  await expect(adopt).toBeDisabled();
  await expect(
    sweep.getByText(
      "The draft changed. Run a new sweep to adopt another value.",
    ),
  ).toBeVisible();
  await openSweepSetup(page, sweep);
  await expect(consent).not.toBeChecked();
  await expect(runSweep).toBeDisabled();
  await expect(await openReproduce()).toBeDisabled();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expect.poll(readEditor).toBe(source.editor);
  await expect(consent).not.toBeChecked();
  await expect(runSweep).toBeDisabled();
  await expect(await openReproduce()).toBeDisabled();
  await closePhonePanelSheet(page);

  await redoDraft(page);
  await expect.poll(readEditor).toBe(adopted);
  await undoDraft(page);
  await expect.poll(readEditor).toBe(source.editor);

  // Set up a 3-point sweep and cancel mid-flight on point 2.
  await consent.check();
  await expect(await openReproduce()).toBeEnabled();
  await closePhonePanelSheet(page);
  await points.getByRole("button", { name: "3", exact: true }).click();
  await lowerInput.fill("0.4");
  await upperInput.fill("0.6");

  // Pause the second real job before exposing its submission response so the
  // cancel button tests a live worker independently of machine speed.
  let submissions = 0;
  await page.route("**/api/generation/jobs", async (route) => {
    if (route.request().method() !== "POST" || ++submissions !== 2) {
      await route.continue();
      return;
    }
    const created = await route.fetch();
    expect(created.ok(), await created.text()).toBeTruthy();
    const job = (await created.json()) as { id: string };
    const paused = await page.request.post(
      `/api/generation/jobs/${job.id}/pause`,
      {
        headers: { Origin: new URL(page.url()).origin },
        data: { owner },
      },
    );
    expect(paused.ok(), await paused.text()).toBeTruthy();
    await route.fulfill({ response: paused });
  });
  await page.getByRole("button", { name: "Run sweep", exact: true }).click();
  // The second job starts only after the first one finishes.
  await expect(sweep.getByText(/^paused ·/u)).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Cancel sweep", exact: true }).click();
  await expect(
    sweep.getByText("Sweep cancelled. Started jobs remain in run history."),
  ).toBeVisible();
  await expect(sweep.getByText(/^cancelled ·/u)).toBeVisible();
  await expect(sweep.getByText("Not started", { exact: true })).toBeVisible();
  expect(submissions).toBe(2);
  expect((await readSource()).definition).toBe(source.definition);
  expect(await readRevision()).toEqual(named);

  const history = await page.request.get("/api/generation/history");
  const data = (await history.json()) as { runs: HistoryRunWire[] };
  const cancelledRun = data.runs.find(({ state }) => state === "cancelled");
  const cancelled = cancelledRun?.provenance.sweep;
  expect(cancelled).toMatchObject({
    parameterKind: "paytable-award",
    parameterKey: "paytable:cherry:4",
    parameterLabel: "Cherry · 4 matches",
    modeId: "base",
    point: 1,
    pointCount: 3,
    centerPoint: 1,
    valueLabel: "0.5×",
    payoutOnly: true,
    sourceMathHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
  });
  expect(
    data.runs.filter(
      ({ provenance }) => provenance.sweep?.studyId === cancelled?.studyId,
    ),
  ).toHaveLength(2);

  // Verify the Run history UI renders the generalized sweep provenance.
  const historyMenu = await openSavedHistory(page, "Runs");
  const runHistory = historyMenu.getByRole("region", { name: "Run history" });
  const cancelledEntry = runHistory.locator("li", {
    hasText: cancelledRun!.id,
  });
  const cancelledSummary = cancelledEntry.locator("summary");
  await expect(cancelledSummary).toBeVisible();
  await cancelledSummary.click();
  await expect(
    cancelledEntry.getByText(`${cancelled!.studyId} · point 2/3`),
  ).toBeVisible();
  await expect(
    cancelledEntry.getByText("Cherry · 4 matches · Base game · 0.5×"),
  ).toBeVisible();
  await expect(
    cancelledEntry
      .locator("dt", { hasText: "Verified center snapshot" })
      .locator("+ dd"),
  ).toHaveText(cancelled!.sourceMathHash);
  await expect(
    cancelledEntry.getByText("Payout targets only", { exact: true }),
  ).toBeVisible();
  await closeDraftMenu(page);
});

test("sweeps Evaluator 8 families with CRN sensitivity metrics, boundary grids and atomic child-mode override adoption", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await signIn(page, owner);

  const fixtureTitle = `Evaluator 8 sweep fixture ${randomUUID().slice(0, 8)}`;
  const { gameId } = await operation(page, {
    type: "create",
    title: fixtureTitle,
    visibility: "private",
    operationId: randomUUID(),
  });
  await operation(page, {
    type: "saveVersionedDraft",
    gameId,
    operationId: randomUUID(),
    expectedDraftVersion: 0,
    definition: await revisionDefinition(evaluator8Fixture),
    editor: encodeEditor(evaluator8Fixture),
  });
  const readSource = () => operation(page, { type: "versionedDraft", gameId });
  const source = await readSource();
  const readEditor = async () => (await readSource()).editor;

  await page.reload();
  await page
    .getByRole("button", {
      name: `Open ${fixtureTitle}`,
      exact: true,
    })
    .click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Analyze" })
    .click();
  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name: "Parameter sweep" })
    .click();
  const sweep = page.getByRole("region", { name: "Parameter Sweep" });

  const parameter = sweep.getByRole("combobox", {
    name: "Parameter",
    exact: true,
  });
  const points = sweep.getByRole("group", { name: "Points", exact: true });
  const lowerInput = sweep.getByLabel(/Lower bound/u);
  const upperInput = sweep.getByLabel(/Upper bound/u);

  // Verify grouped Evaluator 8 parameter families are exposed in Base mode.
  await expect(
    parameter.locator('optgroup[label="Paytable & Win Rules"] option', {
      hasText: "Scatter (star-scatter) · 3 matches",
    }),
  ).toHaveCount(1);
  await expect(
    parameter.locator('optgroup[label="Weights & Reels"] option', {
      hasText: "Reel 1 · Cherry stops",
    }),
  ).toHaveCount(1);
  await expect(
    parameter.locator('optgroup[label="Free Spins"] option', {
      hasText: "Free Spins · Multiplier increment",
    }),
  ).toHaveCount(1);
  await expect(
    parameter.locator('optgroup[label="Grid Effects"] option', {
      hasText: "Grid Effects · Cascade limit",
    }),
  ).toHaveCount(1);
  await expect(
    parameter.locator('optgroup[label="Grid Effects"] option', {
      hasText: "Grid refill · Cherry weight",
    }),
  ).toHaveCount(1);

  // 1. Run a cyclic per-reel stop count sweep (Weights & Reels family) to verify
  // strip regeneration, exact stop counts and CRN metrics end-to-end.
  await parameter.selectOption({ label: "Reel 1 · Cherry stops" });
  await lowerInput.fill("3");
  await upperInput.fill("5");
  await points.getByRole("button", { name: "3", exact: true }).click();
  await selectSweepSetting(page, sweep, "Seeds per point", "64");
  await expect(
    sweep.getByRole("list", { name: "Sweep values" }).locator("li > span"),
  ).toHaveText(["3 stops", "4 stops", "5 stops"]);
  await page.getByRole("button", { name: "Run sweep", exact: true }).click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 45_000 },
  );
  await expect(
    sweep.getByRole("table").locator("tbody tr [data-state=succeeded]"),
  ).toHaveCount(3);

  await openSweepSetup(page, sweep);

  // 2. Boundary sweep on Free Spins multiplierIncrement starting at 0 (centerIndex = 0).
  await parameter.selectOption({ label: "Free Spins · Multiplier increment" });
  await expect(lowerInput).toHaveValue("0");
  await expect(upperInput).toHaveValue("1");
  await upperInput.fill("2");
  await points.getByRole("button", { name: "3", exact: true }).click();
  await selectSweepSetting(page, sweep, "Seeds per point", "64");
  await expect(
    sweep.getByRole("list", { name: "Sweep values" }).locator("li > span"),
  ).toHaveText(["+0×", "+1×", "+2×"]);
  await expect(
    sweep.getByText(/192 search seeds across 3 jobs/u),
  ).toBeVisible();
  await expect(
    sweep.getByText(/1,000-round shared-seed Common Random Numbers sample/u),
  ).toBeVisible();
  await page.getByRole("button", { name: "Run sweep", exact: true }).click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 45_000 },
  );

  // Center must be anchored at index 0 (+0x), with no Lower point.
  if (
    !(await sweep
      .locator(".sweep-evidence")
      .evaluate((element: HTMLDetailsElement) => element.open))
  ) {
    await sweep.getByText("Sweep evidence", { exact: true }).click();
  }
  const pointCards = sweep.locator(".experiment-points").getByRole("listitem");
  await expect(pointCards).toHaveCount(3);
  await expect(
    pointCards.nth(0).getByRole("heading", { name: "Center · +0×" }),
  ).toBeVisible();
  await expect(
    pointCards.nth(1).getByRole("heading", { name: "Point 2 · +1×" }),
  ).toBeVisible();
  await expect(
    pointCards.nth(2).getByRole("heading", { name: "Upper · +2×" }),
  ).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await expect(pointCards.nth(i).getByRole("status")).toContainText(
      "succeeded",
    );
  }

  // Verify Natural (sampled) RTP + 95% CI band, and switch across all metrics & sources.
  const metricGroup = sweep.getByRole("group", { name: "Sweep chart metric" });
  const naturalRtpBtn = metricGroup.getByRole("button", {
    name: "RTP",
    exact: true,
  });
  await expect(naturalRtpBtn).toHaveAttribute("aria-pressed", "true");
  await expect(
    sweep.getByRole("group", { name: "Natural RTP (sampled) by value" }),
  ).toBeVisible();
  await expect(sweep.locator(".sweep-chart-band")).toBeVisible();

  const summaryCallout = sweep.locator(".sweep-evidence .analysis-call");
  const more = sweep.getByRole("button", { name: "More sweep metrics" });
  const metrics = page.getByRole("dialog", {
    name: "Additional sweep metrics",
  });
  await more.click();
  await expect(metrics).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(metrics).toBeHidden();
  await expect(more).toBeFocused();
  async function selectExtraMetric(name: string) {
    if (isPhoneViewport(page)) await more.tap();
    else await more.click();
    const button = page.getByRole("button", { name, exact: true });
    if (isPhoneViewport(page)) await button.tap();
    else await button.click();
    await expect(button).toHaveCount(0);
  }
  await selectExtraMetric("Final RTP");
  await expect(summaryCallout).toContainText("Center (+0×) · Final RTP");

  await metricGroup.getByRole("button", { name: "Hit rate" }).click();
  const sourceGroup = sweep.getByRole("group", { name: "Metric source" });
  await expect(sourceGroup).toBeVisible();
  await expect(summaryCallout).toContainText("Natural Hit Rate (sampled)");
  await sourceGroup.getByRole("button", { name: "Final", exact: true }).click();
  await expect(summaryCallout).toContainText("Final Hit Rate");

  await selectExtraMetric("Volatility");
  await expect(summaryCallout).toContainText("Final Volatility (SD)");
  await sourceGroup
    .getByRole("button", { name: "Natural", exact: true })
    .click();
  await expect(summaryCallout).toContainText("Natural Volatility SD (sampled)");

  await selectExtraMetric("Feature entry");
  await expect(summaryCallout).toContainText("Natural Feature Entry (sampled)");
  await sourceGroup.getByRole("button", { name: "Final", exact: true }).click();
  await expect(summaryCallout).toContainText("Final Feature Entry");

  await selectExtraMetric("Coverage");
  await expect(summaryCallout).toContainText("Coverage");

  // Check Sensitivity comparison table populates all columns for all 3 points.
  const table = sweep.getByRole("table", { name: "Sensitivity comparison" });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.getByRole("button", { name: "Center +0×" })).toBeVisible();
  await expect(
    table.getByRole("button", { name: "Point 2 +1×" }),
  ).toBeVisible();
  await expect(table.getByRole("button", { name: "Upper +2×" })).toBeVisible();
  await expect(table.locator("[data-state=succeeded]")).toHaveCount(3);

  // Inspect Upper (+2x) in the right-rail ParameterSweepInspector.
  await table.getByRole("button", { name: "Upper +2×", exact: true }).click();
  const inspector = utilityPanel(page, "Parameter Sweep");
  await expect(
    inspector.getByRole("heading", {
      name: "Free Spins · Multiplier increment = +2×",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    inspector.getByText("Point 3 of 3 · currently +0×"),
  ).toBeVisible();
  await expect(
    inspector.getByText("Free Spins", { exact: true }),
  ).toBeVisible();
  await expect(
    inspector.getByText("Game-level", { exact: true }),
  ).toBeVisible();
  await inspector.getByText("Point evidence", { exact: true }).click();
  for (const label of [
    "Natural RTP",
    "Final RTP",
    "Natural hit rate",
    "Final hit rate",
    "Natural volatility (SD)",
    "Final volatility (SD)",
    "Natural feature entry",
    "Final · base / free-spins",
    "Represented probability",
  ]) {
    const row = inspector
      .locator(".analysis-kv-row")
      .filter({ has: page.locator("span", { hasText: label }) });
    await expect(row).toBeVisible();
    await expect(row.locator("strong")).not.toHaveText("—");
  }
  await closePhonePanelSheet(page);

  // Confirm Center and Upper share the exact same 64-hex CRN natural seed.
  await pointCards.nth(0).getByText("Point provenance").click();
  await pointCards.nth(2).getByText("Point provenance").click();
  const centerSeed = await pointCards
    .nth(0)
    .locator("dt", { hasText: "Natural CRN seed" })
    .locator("+ dd code")
    .innerText();
  const upperSeed = await pointCards
    .nth(2)
    .locator("dt", { hasText: "Natural CRN seed" })
    .locator("+ dd code")
    .innerText();
  expect(centerSeed).toMatch(/^[0-9a-f]{64}$/u);
  expect(upperSeed).toBe(centerSeed);

  // Assert phone responsiveness with metric source pills + comparison table visible.
  await assertPhoneSweepResponsive(page, sweep);

  await openSweepSetup(page, sweep);

  // 3. Child-mode sweep of inherited Grid Effects in Free Spins mode.
  await selectSweepSetting(page, sweep, "Mode", "free-spins");
  await parameter.selectOption({ label: "Grid Effects · Cascade limit" });
  await expect(
    sweep.getByText("Sweeps Free Spins override only; Base stays unchanged"),
  ).toBeVisible();
  await lowerInput.fill("1");
  await upperInput.fill("3");
  await points.getByRole("button", { name: "3", exact: true }).click();
  await selectSweepSetting(page, sweep, "Seeds per point", "64");
  await expect(
    sweep.getByRole("list", { name: "Sweep values" }).locator("li > span"),
  ).toHaveText(["1 repeat", "2 repeats", "3 repeats"]);
  await page.getByRole("button", { name: "Run sweep", exact: true }).click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 45_000 },
  );

  // Source draft (Base & inherited Free Spins) remains untouched during sweep.
  expect(await readEditor()).toBe(source.editor);

  // Inspector displays override badge for inherited child-mode sweep.
  await table
    .getByRole("button", { name: "Upper 3 repeats", exact: true })
    .click();
  await expect(
    inspector.getByText("Override only · Base unchanged"),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  // Adopt Upper (3 repeats) -> creates Free Spins override while leaving Base limit at 2.
  await page
    .getByRole("button", { name: "Adopt 3 repeats", exact: true })
    .click();
  const expectedAdopted = encodeEditor(
    decodeLinesDraft({
      ...evaluator8Fixture,
      modeOverrides: {
        "free-spins": {
          gridEffects: {
            ...evaluator8Fixture.gridEffects!,
            limit: 3,
          },
        },
      },
    }),
  );
  await expect.poll(readEditor).toBe(expectedAdopted);

  // Single atomic Undo restores exact inherited state with no Free Spins override.
  await undoDraft(page);
  await expect.poll(readEditor).toBe(source.editor);

  await redoDraft(page);
  await expect.poll(readEditor).toBe(expectedAdopted);
  await page.reload();
  await expect.poll(readEditor).toBe(expectedAdopted);

  // Verify generalized history provenance for all three Evaluator 8 sweeps.
  const history = await page.request.get("/api/generation/history");
  const { runs } = (await history.json()) as { runs: HistoryRunWire[] };
  expect(
    runs.some(
      ({ provenance }) =>
        provenance.sweep?.parameterKind === "reel-stop-count" &&
        provenance.sweep.parameterKey === "reel-stop:0:cherry" &&
        provenance.sweep.modeId === "base" &&
        provenance.sweep.centerPoint === 1 &&
        provenance.sweep.pointCount === 3 &&
        provenance.sweep.valueLabel === "5 stops",
    ),
  ).toBe(true);
  expect(
    runs.some(
      ({ provenance }) =>
        provenance.sweep?.parameterKind === "free-spins" &&
        provenance.sweep.parameterKey === "free-spins:multiplierIncrement" &&
        provenance.sweep.modeId === "game" &&
        provenance.sweep.centerPoint === 0 &&
        provenance.sweep.pointCount === 3,
    ),
  ).toBe(true);
  const gridEffectsUpper = runs.find(
    ({ provenance }) =>
      provenance.sweep?.parameterKind === "grid-effects" &&
      provenance.sweep.parameterKey === "grid-effects:limit" &&
      provenance.sweep.modeId === "free-spins" &&
      provenance.sweep.centerPoint === 1 &&
      provenance.sweep.pointCount === 3 &&
      provenance.sweep.valueLabel === "3 repeats",
  );
  expect(gridEffectsUpper).toBeDefined();

  // Verify the Run history UI displays the child-mode sweep provenance cleanly.
  const historyMenu = await openSavedHistory(page, "Runs");
  const runHistory = historyMenu.getByRole("region", { name: "Run history" });
  const gridEntry = runHistory.locator("li", {
    hasText: gridEffectsUpper!.id,
  });
  await expect(gridEntry.locator("summary")).toBeVisible();
  await gridEntry.locator("summary").click();
  await expect(
    gridEntry.getByText(
      `${gridEffectsUpper!.provenance.sweep!.studyId} · point 3/3`,
    ),
  ).toBeVisible();
  await expect(
    gridEntry.getByText(
      "Grid Effects · Cascade limit · Free Spins · 3 repeats",
    ),
  ).toBeVisible();
  await closeDraftMenu(page);
});
