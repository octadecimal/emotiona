import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  openDraftMenu,
  openUtilityPanel,
  utilityPanel,
} from "./studio-panels";
import { expectCappedRows, expectNoPageScroll, rect } from "./wide-layout";

test.use({ storageState: { cookies: [], origins: [] } });

async function expectSampleSetupFits(page: Page, setup: Locator) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("The test needs a fixed viewport.");
  const widths = isPhoneViewport(page) ? [viewport.width] : [1280, 1150];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: viewport.height });
      const size = await setup.getByRole("combobox").boundingBox();
      const seed = setup.getByRole("textbox", { name: "Sample seed" });
      expect(size).not.toBeNull();
      expect(
        await seed.evaluate((input: HTMLInputElement, picker) => {
          const box = input.closest("label")!.getBoundingClientRect();
          const container = input.form!.getBoundingClientRect();
          const style = getComputedStyle(input);
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d")!;
          context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const width =
            input.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);
          return {
            fits: width >= context.measureText(input.placeholder).width,
            separates:
              picker.x + picker.width <= box.left + 1 ||
              picker.y + picker.height <= box.top + 1,
            contained:
              box.left >= container.left - 1 &&
              box.right <= container.right + 1,
          };
        }, size!),
        `Sample setup at ${width}px`,
      ).toEqual({ fits: true, separates: true, contained: true });
      if (isPhoneViewport(page)) {
        const source = setup.getByRole("group", { name: "Sample source" });
        const track = await source.boundingBox();
        const natural = await source
          .getByRole("button", { name: "Natural" })
          .boundingBox();
        const final = await source
          .getByRole("button", { name: "Final" })
          .boundingBox();
        expect(track).not.toBeNull();
        expect(natural).not.toBeNull();
        expect(final).not.toBeNull();
        expect(Math.abs(natural!.width - final!.width)).toBeLessThan(2);
        expect(natural!.width + final!.width).toBeGreaterThan(
          track!.width * 0.95,
        );
      }
    }
  } finally {
    if (!isPhoneViewport(page)) await page.setViewportSize(viewport);
  }
}

async function createRun(
  page: Page,
  owner: string,
  cap: string,
  strip = ["A", "B", "B", "B"],
  exacts = [{ payout: cap, probability: { numerator: "1", denominator: "1" } }],
  awards = [
    { symbolId: "A", count: 5, amount: ["6"], quantize: "exact" as const },
  ],
  enumerationLimit = strip.length,
) {
  const id = randomBytes(16).toString("hex");
  const url = `/api/generation/jobs/${id}`;
  const created = await page.request.post("/api/generation/jobs", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft: {
        version: 1,
        evaluatorVersion: 1,
        streamVersion: 1,
        id: "analysis-demo",
        modeId: "base",
        modes: [
          {
            id: "base",
            symbols: [...new Set(["A", "B", ...strip])],
            strips: [strip, ["A"], ["A"], ["A"], ["A"]],
            lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
            awards,
          },
        ],
      },
      plan: {
        cap,
        exacts,
        ranges: [],
      },
      settings: {
        seedPrefix: Array<number>(24).fill(0),
        seedBudget: 64,
        evidenceSeeds: 0,
        enumerationLimit,
        maxRetained: 64,
      },
    },
  });
  expect(created.status()).toBe(202);
  await expect
    .poll(async () => (await page.request.get(`${url}/result`)).status())
    .toBe(200);
  const artifactDigest = async (kind: "input" | "result") => {
    const response = await page.request.get(`${url}/${kind}`);
    expect(response.ok()).toBeTruthy();
    const hash = /^"([a-f0-9]{64})"$/u.exec(
      response.headers()["etag"] ?? "",
    )?.[1];
    if (!hash) throw new Error("Expected a strong artifact ETag.");
    return hash;
  };
  const [inputDigest, resultDigest] = await Promise.all([
    artifactDigest("input"),
    artifactDigest("result"),
  ]);
  return { id, inputDigest, resultDigest };
}

test("keeps ordinary Natural and Final percentages on one line", async ({
  page,
}, testInfo) => {
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();
  const run = await createRun(
    page,
    owner,
    "4000000",
    ["A", "A", "B", "B", "B", "B", "B"],
    [
      {
        payout: "0",
        probability: { numerator: "349383", denominator: "500000" },
      },
      {
        payout: "4000000",
        probability: { numerator: "150617", denominator: "500000" },
      },
    ],
  );
  await page.evaluate(
    ({ owner, run }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs: [run], selected: null }),
      );
    },
    { owner, run },
  );
  await page.reload();
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await openStage(page, "Generate");
  const saved = page.getByRole("region", { name: "Saved results" });
  const result = saved.locator(`li[data-run-id="${run.id}"] button`).first();
  await result.click();
  await expect(result).toHaveAttribute("aria-pressed", "true");
  await openStage(page, "Analyze");
  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name: "Overview" })
    .click();
  const summary = page.getByRole("region", { name: "Natural to final" });
  await expect(summary).toBeVisible();
  // From 1600px the card shares its row with Payout ranges.
  const widths = isPhoneViewport(page) ? [320, 390] : [1280, 1600];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 640 ? 800 : 844 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const [label, [natural, final]] of [
      ["RTP", ["114.2857%", "120.4936%"]],
      ["Hit rate", ["28.5714%", "30.1234%"]],
      ["Profit (over 1×)", ["28.5714%", "30.1234%"]],
    ] as const) {
      const row = summary.getByRole("row").filter({
        has: page.getByRole("rowheader", { name: label, exact: true }),
      });
      for (const [series, text] of [
        ["Natural", natural],
        ["Final", final],
      ] as const) {
        const value = row
          .locator(`td[data-series="${series}"]`)
          .getByText(text, { exact: true });
        await expect(value).toBeVisible();
        const lines = await value.evaluate((value) => {
          const range = document.createRange();
          range.selectNodeContents(value);
          return new Set(Array.from(range.getClientRects(), (rect) => rect.top))
            .size;
        });
        expect.soft(lines, `${text} in ${label} at ${width}px`).toBe(1);
      }
    }
  }
});

test("analyzes a real targeted run and preserves its inspector across widths", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  const run = await createRun(page, owner, "4000000");
  const secondRun = await createRun(page, owner, "2000000");
  const repeat = await createRun(page, owner, "4000000");
  const breakdownRequest = {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      owner,
      inputDigest: run.inputDigest,
      resultDigest: run.resultDigest,
      payout: "4000000",
    },
  };
  const breakdownPath = `/api/generation/jobs/${run.id}/breakdown`;
  const stale = await page.request.post(breakdownPath, {
    ...breakdownRequest,
    data: { ...breakdownRequest.data, resultDigest: secondRun.resultDigest },
  });
  expect(stale.status()).toBe(404);
  const otherOwner = await page.request.post(breakdownPath, {
    ...breakdownRequest,
    data: { ...breakdownRequest.data, owner: "studio-root" },
  });
  expect(otherOwner.status()).toBe(409);
  // Seed the browser's saved-result reference as if this completed job had
  // been discovered earlier. The production picker authenticates both artifacts.
  await page.evaluate(
    ({ owner, runs }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs, selected: null }),
      );
    },
    { owner, runs: [run, secondRun, repeat] },
  );
  await page.reload();
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await openStage(page, "Analyze");
  await expect(
    page.getByRole("heading", { name: "Parameter sweep", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .locator(".sweep-locked-description")
      .getByText("Generate or select a result first", { exact: true }),
  ).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "Analysis views" });
  await expect(
    navigation.getByRole("button", { name: "Sessions" }),
  ).toBeDisabled();
  await expect(
    navigation.getByRole("button", { name: "Convergence" }),
  ).toBeDisabled();
  await expect(
    navigation.getByRole("button", { name: "Parameter sweep" }),
  ).toBeEnabled();
  await openStage(page, "Generate");
  const savedRegion = page.getByRole("region", { name: "Saved results" });
  const saved = savedRegion
    .locator(`li[data-run-id="${run.id}"] button`)
    .first();
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const started = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  const startSearch = page.getByRole("button", {
    name: "Start search",
    exact: true,
  });
  if (!(await startSearch.isVisible().catch(() => false))) {
    const runTab = page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Run" });
    if (await runTab.isVisible().catch(() => false)) {
      await runTab.click();
    } else {
      await page
        .getByRole("region", { name: "Live search" })
        .getByRole("button", { name: "Budget", exact: true })
        .click();
    }
  }
  await startSearch.click();
  const submission = await started;
  expect(submission.status(), await submission.text()).toBe(202);
  const active: unknown = await submission.json();
  expect(active).toMatchObject({ id: expect.any(String), state: "queued" });
  expect(active).not.toMatchObject({ id: run.id });
  await closePhonePanelSheet(page);
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await openStage(page, "Analyze");

  await expect(navigation).toHaveCount(1);
  await expect(
    navigation.getByRole("button", { name: "Sessions" }),
  ).toBeEnabled();
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(page.locator("aside:visible")).toHaveCount(
    isPhoneViewport(page) ? 0 : 1,
  );
  await expect(
    analyze.locator(".analysis-kpis").getByText("400%", { exact: true }),
  ).toBeVisible();
  await openUtilityPanel(page, "Inspector");
  const inspector = utilityPanel(page, "Range inspector");
  await inspector.getByRole("tab", { name: "Run details" }).click();
  await expect(
    inspector.getByRole("code").filter({ hasText: run.id }),
  ).toBeVisible();
  await expect(
    page.getByText(/Exact enumeration of 4 possibilities/u),
  ).toBeVisible();
  await inspector.getByRole("tab", { name: "Range", exact: true }).click();
  await closePhonePanelSheet(page);
  await page.getByText("Round statistics and limits", { exact: true }).click();
  await expect(page.getByText("6×", { exact: true })).toBeVisible();
  await navigation.getByRole("button", { name: "Distribution" }).click();
  const chart = analyze.getByRole("group", { name: "Exact payouts chart" });
  const bar = chart.getByRole("button", { name: "4× payout" });
  await expectCappedRows(page, analyze.locator(".result-payout-card"));
  await bar.click();
  await expect(inspector).toContainText("4× per paid round");
  await expect(inspector.getByText("25%", { exact: true })).toBeVisible();
  await closePhonePanelSheet(page);
  const exactRow = analyze.getByRole("button", { name: "Inspect 4× return" });
  for (const [measure, description] of [
    ["Chance", "Natural Chance, 25% Planned Chance, 100% Final Chance, 100%"],
    [
      "RTP",
      "Natural RTP contribution, 100 pp Planned RTP contribution, 400 pp Final RTP contribution, 400 pp",
    ],
    [
      "Variance",
      "Natural Variance share, 75% Planned Variance share, unavailable Final Variance share, unavailable",
    ],
  ] as const) {
    await analyze.getByRole("button", { name: measure, exact: true }).click();
    await expect(bar).toHaveAccessibleDescription(description);
    await expect(exactRow).toHaveAccessibleDescription(description);
  }
  const legend = analyze.locator(".result-legend");
  await expect(legend.locator('[data-series="Natural"]')).toHaveCSS(
    "opacity",
    "0.38",
  );
  await expect(legend.locator('[data-series="Planned"]')).toHaveCSS(
    "border-top-style",
    "dashed",
  );
  await expect(legend.locator('[data-series="Final"]')).toHaveCSS(
    "opacity",
    "1",
  );
  await exactRow.click();
  await expect(inspector).toContainText("4× per paid round");
  await inspector.getByRole("button", { name: "Replay a 4× round" }).click();
  await expect(
    inspector.getByRole("heading", { name: "Recorded event" }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Clear" }).click();
  await closePhonePanelSheet(page);
  if (isPhoneViewport(page)) {
    await openUtilityPanel(page, "Inspector");
  }
  await expect(
    utilityPanel(page, "Range inspector").getByText("75%", { exact: true }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  const first = page.viewportSize();
  if (!first) throw new Error("Expected an explicit test viewport.");
  for (const width of [1280, 1100, 1040, 1030, 900, 768, 600, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(
      page.locator(`main.studio-shell.is-${width > 640 ? "desktop" : "phone"}`),
    ).toBeVisible();
    if (width > 640) {
      await openUtilityPanel(page, "Inspector");
      await expect(page.locator("aside:visible")).toHaveCount(1);
    } else {
      await expect(page.locator("aside:visible")).toHaveCount(0);
      await expect(
        analyze.getByText("payout × wager", { exact: true }),
      ).toBeVisible();
    }
    if (width > 640) {
      await expect
        .poll(async () =>
          Math.round((await navigation.boundingBox())?.width ?? 0),
        )
        .toBeGreaterThanOrEqual(170);
      await expect
        .poll(async () =>
          Math.round((await navigation.boundingBox())?.width ?? 0),
        )
        .toBeLessThanOrEqual(216);
      const expectedAsideWidth = 320;
      await expect
        .poll(async () =>
          Math.round(
            (await page.locator("aside:visible").boundingBox())?.width ?? 0,
          ),
        )
        .toBe(expectedAsideWidth);
    } else {
      // Phone renders sections as the horizontal scrolling pill strip.
      await expect
        .poll(async () =>
          Math.round((await navigation.boundingBox())?.height ?? 0),
        )
        .toBeGreaterThanOrEqual(48);
      await expect
        .poll(async () =>
          Math.round((await navigation.boundingBox())?.height ?? 0),
        )
        .toBeLessThanOrEqual(64);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  const second =
    first.width === 320
      ? { width: 1400, height: 900 }
      : { width: 320, height: 640 };
  for (const viewport of [second, first]) {
    await page.setViewportSize(viewport);
    await expect(
      page.locator(
        `main.studio-shell.is-${isPhoneViewport(page) ? "phone" : "desktop"}`,
      ),
    ).toBeVisible();
    await expect(navigation).toHaveCount(1);
    const exact = page
      .getByRole("rowgroup", { name: "Exact returns in 1–5×" })
      .getByRole("button", { name: "Inspect 4× return" });
    await expect(exact).toHaveAttribute("aria-pressed", "true");
    await expect(exact).toHaveAccessibleDescription(
      /Natural Variance share,\s*75%.*Planned.*Final/u,
    );
    await openUtilityPanel(page, "Inspector");
    await expect(utilityPanel(page, "Range inspector")).toContainText(
      "4× per paid round",
    );
    await closePhonePanelSheet(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
  }
  await navigation.getByRole("button", { name: "Overview" }).click();
  if (isPhoneViewport(page)) {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const ranges = analyze.getByRole("group", {
        name: "Payout ranges chart",
      });
      await expect(ranges.getByText("0×", { exact: true })).toBeVisible();
      const summary = analyze.getByRole("region", { name: "Natural to final" });
      await expect(
        summary.getByRole("columnheader", { name: "Natural", exact: true }),
      ).toBeAttached();
      await expect(
        summary.getByRole("columnheader", { name: "Final", exact: true }),
      ).toBeAttached();
      await expect(
        summary
          .getByRole("row", { name: /^RTP/u })
          .getByText("→", { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize(first);
  }
  if (isPhoneViewport(page)) {
    await openUtilityPanel(page, "Inspector");
  }
  await expect(utilityPanel(page, "Range inspector")).toContainText(
    "4× per paid round",
  );
  await closePhonePanelSheet(page);

  await navigation.getByRole("button", { name: "Symbols & lines" }).click();
  const symbols = analyze.getByRole("region", { name: "Symbols & Lines" });
  await expect(page.locator("aside:visible")).toHaveCount(
    isPhoneViewport(page) ? 0 : 1,
  );
  await expect(symbols.locator(".breakdown-stack")).toBeVisible();
  await expect(
    symbols.getByText("Total credited RTP", { exact: true }),
  ).toBeVisible();
  await expect(
    symbols.getByText("400.00", { exact: true }).first(),
  ).toBeVisible();
  await expectCappedRows(page, symbols.locator(".breakdown-panel"));
  await symbols
    .getByRole("group", { name: "Attribution dimension" })
    .getByRole("button", { name: "Paylines" })
    .click();
  await expect(symbols.locator(".analysis-linegrid")).toBeVisible();
  await symbols
    .getByRole("group", { name: "Attribution dimension" })
    .getByRole("button", { name: "Symbols" })
    .click();
  await symbols.getByLabel("Breakdown payout").selectOption("4000000");
  const symbolsInspector = utilityPanel(page, "Symbols & Lines");
  const selectSymbol = async () => {
    await symbols.getByRole("button", { name: /^A\b/u }).first().click();
    await expect(
      symbolsInspector.getByRole("heading", { name: "A", exact: true }),
    ).toBeVisible();
  };
  await selectSymbol();
  await symbolsInspector
    .getByRole("button", { name: /Inspect award event/u })
    .first()
    .click();
  await expect(
    symbolsInspector.getByRole("heading", { name: "Award applied" }),
  ).toBeVisible();
  await expect(
    symbolsInspector.getByText("Requested").locator(".."),
  ).toContainText("6×");
  await expect(
    symbolsInspector.getByText("Credited").locator(".."),
  ).toContainText("4×");
  await expect(
    symbolsInspector.getByRole("table", { name: "Recorded grid" }),
  ).toBeVisible();
  await symbolsInspector
    .getByRole("button", { name: "Previous event" })
    .click();
  await expect(
    symbolsInspector.getByRole("heading", { name: "Award applied" }),
  ).toHaveCount(0);
  await symbolsInspector.getByRole("button", { name: "Next event" }).click();
  await expect(
    symbolsInspector.getByRole("heading", { name: "Award applied" }),
  ).toBeVisible();
  if (isPhoneViewport(page)) {
    await symbolsInspector
      .getByRole("button", { name: "Back to symbol" })
      .click();
  } else {
    await symbolsInspector
      .getByRole("tab", { name: "Symbol", exact: true })
      .click();
  }
  await expect(
    symbolsInspector.getByRole("heading", { name: "A", exact: true }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await symbols.getByRole("button", { name: "Awards", exact: true }).click();
  await expect(
    symbols.getByRole("heading", { name: "Every award" }),
  ).toBeVisible();
  await expect(
    symbols.getByRole("heading", { name: "RTP by symbol" }),
  ).toHaveCount(0);
  await navigation.getByRole("button", { name: "Pool diversity" }).click();
  const diversity = analyze.getByRole("region", { name: "Pool Diversity" });
  await expect(diversity.getByLabel("Breakdown payout")).toHaveValue("4000000");
  await expect(
    diversity.getByRole("heading", { name: "Variety within payouts" }),
  ).toBeVisible();
  await expect(
    diversity.getByText("Distinct experiences", { exact: true }),
  ).toBeVisible();
  await expectCappedRows(page, diversity.locator(".breakdown-panel"));
  await diversity
    .getByRole("button", { name: "Experiences", exact: true })
    .click();
  await expect(
    diversity.getByRole("heading", { name: "Variety within payouts" }),
  ).toHaveCount(0);
  await diversity
    .locator(".breakdown-experience-rows")
    .getByRole("button")
    .first()
    .click();
  const diversityInspector = utilityPanel(page, "Pool Diversity");
  await expect(diversityInspector.getByText(/\d+\.\d{4}%/u)).toBeVisible();
  const exactChance = diversityInspector.getByRole("button", {
    name: /\d+\.\d{4}%.*exact fraction/u,
  });
  if (isPhoneViewport(page)) {
    await exactChance.tap();
  } else {
    await exactChance.focus();
    await exactChance.press("Enter");
  }
  await expect(exactChance).toHaveAttribute("aria-expanded", "true");
  await diversityInspector
    .getByRole("button", { name: /Inspect experience event/u })
    .first()
    .click();
  await expect(diversityInspector).toContainText("Grid revealed");
  await closePhonePanelSheet(page);
  const comparisons: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith("/diversity")
    ) {
      comparisons.push(request.url());
    }
  });
  await diversity.getByRole("button", { name: "Natural play" }).click();
  await diversity
    .getByRole("button", { name: "Compare natural draws" })
    .click();
  await expect(
    diversity.getByText("Natural matches", { exact: true }),
  ).toBeVisible();
  await expect(
    diversity.getByText("Final weighted pool", { exact: true }),
  ).toBeVisible();
  const requestsAfterComparison = comparisons.length;
  expect(requestsAfterComparison).toBeGreaterThan(0);
  await diversity.getByRole("button", { name: "Ranges", exact: true }).click();
  await diversity.getByRole("button", { name: "Natural play" }).click();
  await expect(
    diversity.getByRole("button", { name: "Compare natural draws" }),
  ).toBeVisible();
  expect(comparisons).toHaveLength(requestsAfterComparison);
  await navigation
    .getByRole("button", { name: "Features", exact: true })
    .click();
  await expect(
    analyze.getByText("No feature entries at 4×", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(first.width);

  const samplePath = `/api/generation/jobs/${run.id}/sample`;
  const resultPath = `/api/generation/jobs/${run.id}/result`;
  const originalPool = await (await page.request.get(resultPath)).text();
  const sampleSeeds: number[][] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === samplePath) {
      sampleSeeds.push((request.postDataJSON() as { seed: number[] }).seed);
    }
  });
  await navigation.getByRole("button", { name: "Sessions" }).click();
  const sessions = analyze.getByRole("region", { name: "Sessions" });
  const review = page.getByRole("button", {
    name: "Review for export",
    exact: true,
  });
  const runSample = page.getByRole("button", {
    name: "Run sample",
    exact: true,
  });
  await expect(sessions.getByText("No sample yet")).toBeVisible();
  await expectSampleSetupFits(page, sessions);
  await expect(runSample).toHaveClass(/button-primary/u);
  if (!isPhoneViewport(page)) {
    await expect(review).toHaveClass(/button-secondary/u);
    await expect(
      utilityPanel(page, "Session replay").getByRole("region", {
        name: "Selected run",
      }),
    ).toContainText("Retained seeds");
  }
  expect(sampleSeeds).toHaveLength(0);
  const seed = "1".repeat(64);
  await sessions.getByLabel("Sample seed").fill(seed);
  await sessions.getByLabel("Rounds per session").selectOption("10");
  await runSample.click();
  const ranks = sessions.getByRole("table", {
    name: "Sessions by ending balance",
  });
  await expect(ranks).toBeVisible();
  await expect(review).toHaveClass(/button-primary/u);
  const naturalRanks = await ranks.innerText();
  await expectCappedRows(page, sessions.locator(".sample-rows"));
  const lowest = ranks.getByRole("button", { name: /Lowest/u });
  await lowest.click();
  if (!isPhoneViewport(page)) {
    await expect(lowest).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
  await expect(utilityPanel(page, "Session replay")).toContainText(
    "Full session",
  );
  await closePhonePanelSheet(page);
  const replay = sessions.getByRole("slider", { name: "Replay round" });
  await replay.press("Home");
  await expect(sessions.getByText(/Round 1 of 10/u)).toBeVisible();
  await replay.press("End");
  if (isPhoneViewport(page)) {
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await openUtilityPanel(page, "Inspector");
  }
  const sessionInspector = utilityPanel(page, "Session replay");
  await expect(
    sessionInspector.getByText("10 of 10", { exact: true }),
  ).toBeVisible();
  await sessionInspector.getByRole("tab", { name: "Run details" }).click();
  await expect(sessionInspector.getByText(seed, { exact: true })).toBeVisible();
  if (isPhoneViewport(page)) {
    await sessionInspector
      .getByRole("tab", { name: "Session", exact: true })
      .click();
  } else {
    await ranks.getByRole("button", { name: /Lowest/u }).click();
    await expect(
      sessionInspector.getByRole("tab", { name: "Session", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  }
  await closePhonePanelSheet(page);
  expect(sampleSeeds).toHaveLength(1);

  async function sessionSetup() {
    if (isPhoneViewport(page)) {
      await sessions.getByRole("button", { name: "Edit", exact: true }).tap();
      return page.getByRole("dialog", { name: "Sample setup" });
    }
    return sessions;
  }
  let setup = await sessionSetup();
  await expectSampleSetupFits(page, setup);
  await setup.getByRole("button", { name: "Run again", exact: true }).click();
  await expect.poll(() => ranks.innerText()).toBe(naturalRanks);
  expect(sampleSeeds).toHaveLength(2);
  expect(sampleSeeds[1]).toEqual(sampleSeeds[0]);
  setup = await sessionSetup();
  await setup
    .getByRole("group", { name: "Sample source" })
    .getByRole("button", { name: "Final", exact: true })
    .click();
  await setup.getByRole("button", { name: "Run sample", exact: true }).click();
  await expect(ranks.getByRole("row", { name: /Highest/u })).toContainText(
    "30×",
  );
  if (isPhoneViewport(page)) await openUtilityPanel(page, "Inspector");
  await expect(sessionInspector.getByText("400%", { exact: true })).toHaveCount(
    2,
  );
  await closePhonePanelSheet(page);
  expect(sampleSeeds).toHaveLength(3);

  await navigation.getByRole("button", { name: "Convergence" }).click();
  const convergence = analyze.getByRole("region", { name: "Convergence" });
  await expect(convergence.getByText("No sample yet")).toBeVisible();
  await expectSampleSetupFits(page, convergence);
  await expect(runSample).toHaveClass(/button-primary/u);
  await convergence.getByLabel("Sample seed").fill(seed);
  await convergence.getByLabel("Maximum sample size").selectOption("1000");
  await runSample.click();
  await expect(
    convergence.getByText("Approx. 95% interval", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    convergence.locator("svg.analysis-plot-deep polygon.analysis-plot-band"),
  ).toHaveCount(1);
  await expect(
    convergence.locator("svg.analysis-plot-deep circle.analysis-plot-dot"),
  ).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  await expectCappedRows(page, convergence.locator(".sample-rows"));
  const plot = convergence.locator("svg.analysis-plot-deep");
  expect(
    await plot.evaluate((svg: SVGSVGElement) =>
      [...svg.querySelectorAll("text")].every((label) => {
        const { x, width } = label.getBBox();
        return x >= 0 && x + width <= svg.viewBox.baseVal.width;
      }),
    ),
  ).toBe(true);
  await expect(convergence.getByRole("slider")).toHaveCount(0);
  const checkpoint = convergence.getByRole("button", { name: /^100 rounds/u });
  await checkpoint.click();
  const checkpointInspector = utilityPanel(page, "Convergence");
  await expect(checkpointInspector).toContainText("100 rounds");
  await expect(
    checkpointInspector.getByText("Known RTP", { exact: true }).locator(".."),
  ).toContainText("100%");
  if (!isPhoneViewport(page)) {
    await checkpointInspector.getByRole("tab", { name: "Run details" }).click();
    await checkpoint.click();
    await expect(
      checkpointInspector.getByRole("tab", {
        name: "Checkpoint",
        exact: true,
      }),
    ).toHaveAttribute("aria-selected", "true");
  }
  await closePhonePanelSheet(page);
  if (isPhoneViewport(page))
    await convergence.getByRole("button", { name: "Edit", exact: true }).tap();
  const checkpointSetup = page.getByRole("dialog", { name: "Sample setup" });
  await expectSampleSetupFits(
    page,
    isPhoneViewport(page) ? checkpointSetup : convergence,
  );
  if (isPhoneViewport(page))
    await checkpointSetup.getByRole("button", { name: "Close" }).tap();
  expect(sampleSeeds).toHaveLength(4);
  if (isPhoneViewport(page)) {
    await page.getByRole("button", { name: "New sample", exact: true }).tap();
  } else {
    await convergence
      .getByRole("button", { name: "New sample", exact: true })
      .click();
  }
  await expect(checkpoint).toBeVisible();
  expect(sampleSeeds).toHaveLength(5);
  expect(sampleSeeds[4]).not.toEqual(sampleSeeds[3]);
  await navigation.getByRole("button", { name: "Compare runs" }).click();
  const comparison = page.getByRole("region", { name: "Compare Runs" });
  if (!isPhoneViewport(page)) {
    for (const width of [1040, 1100]) {
      await page.setViewportSize({ width, height: 800 });
      const navBox = await navigation.boundingBox();
      const panelBox = await comparison.boundingBox();
      expect(navBox).not.toBeNull();
      expect(panelBox).not.toBeNull();
      expect(navBox!.width).toBeGreaterThanOrEqual(170);
      expect(navBox!.width).toBeLessThanOrEqual(216);
      expect(panelBox!.x).toBeGreaterThanOrEqual(navBox!.x + navBox!.width);
      expect(panelBox!.width).toBeGreaterThan(450);
    }
    await page.setViewportSize(first);
  }
  await comparison
    .getByLabel("Other run", { exact: true })
    .selectOption(repeat.id);
  const compareAction = page.getByRole("button", {
    name: "Compare",
    exact: true,
  });
  await expect(compareAction).toHaveClass(/button-primary/u);
  await compareAction.click();
  const comparisonStatus = comparison
    .getByRole("status")
    .filter({ hasText: /align|withheld|can be compared/u });
  await expect(comparisonStatus).toContainText(
    isPhoneViewport(page)
      ? "These runs can be compared"
      : "Payout units, execution versions and limit policy align.",
  );
  await expect(comparisonStatus).toContainText(
    "Same math, plan and search inputs",
  );
  await expect(comparisonStatus.getByRole("button")).toHaveCount(0);
  await expect(
    comparison.getByRole("button", { name: "What differs" }),
  ).toBeVisible();
  await expect(
    comparison.getByRole("row", { name: /Natural RTP/u }),
  ).toContainText("+0 pp");
  await expect(
    comparison.getByRole("heading", { name: "Where return changed" }),
  ).toBeVisible();
  await expect(comparison.locator(".comparison-range")).toHaveCount(1);
  await expectCappedRows(page, comparison.locator(".sample-rows"));
  await expect(review).toHaveClass(/button-primary/u);
  if (isPhoneViewport(page)) {
    await openUtilityPanel(page, "Inspector");
  }
  const comparisonInspector = utilityPanel(page, "Compare Runs");
  await expect(comparisonInspector).toContainText("What differs");
  await comparisonInspector
    .getByRole("tab", { name: "Provenance", exact: true })
    .click();
  await expect(
    comparisonInspector.getByText(run.id, { exact: true }),
  ).toBeVisible();
  await comparisonInspector
    .getByRole("button", { name: "Other run", exact: true })
    .click();
  await expect(
    comparisonInspector.getByText(repeat.id, { exact: true }),
  ).toBeVisible();
  if (!isPhoneViewport(page)) {
    await comparison
      .getByRole("button", { name: "What differs", exact: true })
      .click();
    await expect(
      comparisonInspector.getByRole("tab", {
        name: "Differences",
        exact: true,
      }),
    ).toHaveAttribute("aria-selected", "true");
  }
  await closePhonePanelSheet(page);
  if (isPhoneViewport(page))
    await comparison.getByRole("button", { name: "Change", exact: true }).tap();
  await comparison
    .getByLabel("Other run", { exact: true })
    .selectOption(secondRun.id);
  await compareAction.click();
  await expect(comparisonStatus).toContainText(
    "Incompatible comparison. Differences are withheld.",
  );
  await expect(comparisonStatus).toContainText(
    "Configured payout caps differ.",
  );
  await expect(comparisonStatus).toContainText(/changed/u);
  await expect(comparisonStatus.getByRole("status")).toHaveCount(0);
  await expect(
    comparison.getByRole("row", { name: /Natural RTP/u }),
  ).not.toContainText(" pp");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(first.width);

  await navigation.getByRole("button", { name: "Sessions" }).click();
  await expect(
    ranks
      .getByRole("row", { name: /Highest/u })
      .getByText("30×", { exact: true }),
  ).toBeVisible();
  expect(sampleSeeds).toHaveLength(5);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(first.width);
  expect(await (await page.request.get(resultPath)).text()).toBe(originalPool);
  const activeRun = active as { id: string };
  await expect
    .poll(async () =>
      (
        await page.request.get(`/api/generation/jobs/${activeRun.id}/result`)
      ).status(),
    )
    .toBe(200);

  const sampleRequest = {
    owner,
    source: "natural",
    seed: Array<number>(32).fill(0),
    rounds: 1,
    inputDigest: run.inputDigest,
    resultDigest: run.resultDigest,
  };
  const headers = { Origin: new URL(page.url()).origin };
  for (const [data, status] of [
    [{ ...sampleRequest, resultDigest: secondRun.resultDigest }, 404],
    [{ ...sampleRequest, owner: "another-owner" }, 409],
    [{ ...sampleRequest, rounds: 10001 }, 400],
  ] as const) {
    expect(
      (await page.request.post(samplePath, { headers, data })).status(),
    ).toBe(status);
  }

  await navigation.getByRole("button", { name: "Symbols & lines" }).click();
  await expect(symbols.getByLabel("Breakdown payout")).toHaveValue("4000000");
  await symbols.getByRole("button", { name: "Symbols", exact: true }).click();
  await selectSymbol();
  await symbolsInspector
    .getByRole("button", { name: /Inspect award event/u })
    .first()
    .click();
  await expect(
    symbolsInspector.getByText("Credited").locator(".."),
  ).toContainText("4×");
  await closePhonePanelSheet(page);
  await openStage(page, "Generate");
  if (!(await savedRegion.isVisible().catch(() => false))) {
    const runTab = page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Run" });
    if (await runTab.isVisible().catch(() => false)) {
      await runTab.click();
    } else {
      await page
        .getByRole("region", { name: "Live search" })
        .getByRole("button", { name: "Budget", exact: true })
        .click();
    }
  }
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await closePhonePanelSheet(page);
  await openStage(page, "Analyze");
  const runPicker = page.getByLabel("Run", { exact: true });
  const sweepTab = navigation.getByRole("button", {
    name: "Parameter sweep",
    exact: true,
  });
  const overviewTab = navigation.getByRole("button", {
    name: "Overview",
    exact: true,
  });
  await expect(runPicker).toHaveCount(1);
  await expect(runPicker).toHaveValue(run.id);
  await sweepTab.click();
  await expect(runPicker).toHaveCount(1);
  await runPicker.selectOption(secondRun.id);
  await expect(runPicker).toHaveValue(secondRun.id);
  await overviewTab.click();
  await expect(runPicker).toHaveCount(1);
  await expect(runPicker).toHaveValue(secondRun.id);
  await expect(
    analyze.locator(".analysis-kpis").getByText("200%", { exact: true }),
  ).toBeVisible();
  await openUtilityPanel(page, "Inspector");
  await inspector.getByRole("tab", { name: "Run details" }).click();
  await expect(
    inspector.getByRole("code").filter({ hasText: secondRun.id }),
  ).toBeVisible();
  await inspector.getByRole("tab", { name: "Range", exact: true }).click();
  await expect(utilityPanel(page, "Range inspector")).toContainText(
    "0× per paid round",
  );
  await closePhonePanelSheet(page);
  await sweepTab.click();
  await expect(runPicker).toHaveCount(1);
  await expect(runPicker).toHaveValue(secondRun.id);
  await overviewTab.click();
  await expect(runPicker).toHaveCount(1);
  await expect(runPicker).toHaveValue(secondRun.id);
  await navigation.getByRole("button", { name: "Sessions" }).click();
  await expect(sessions.getByLabel("Sample seed")).toHaveValue("");
  await expect(sessions.getByText("No sample yet")).toBeVisible();
  await navigation.getByRole("button", { name: "Symbols & lines" }).click();
  await expect(symbols.getByLabel("Breakdown payout")).toHaveValue("");
  await expect(
    symbols.getByText("200.00", { exact: true }).first(),
  ).toBeVisible();
  if (isPhoneViewport(page)) {
    await openUtilityPanel(page, "Inspector");
  }
  await symbolsInspector
    .getByRole("tab", { name: "Event", exact: true })
    .click();
  await expect(symbolsInspector.getByText("No event selected")).toBeVisible();
  await expect(
    symbolsInspector.getByText("Credited", { exact: true }),
  ).toHaveCount(0);
  await closePhonePanelSheet(page);
});

test("keeps wide charts and totals across the window and stops rows at 1100px", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  const phone = isPhoneViewport(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  // Forty payouts, one per first-reel symbol: more bars than the chart can hold.
  const values = Array.from({ length: 40 }, (_, index) => index + 1);
  const wideRun = (enumerationLimit: number) =>
    createRun(
      page,
      owner,
      "40000000",
      values.map((value) => `S${value}`),
      values.map((value) => ({
        payout: `${value}000000`,
        probability: { numerator: "1", denominator: "40" },
      })),
      values.map((value) => ({
        symbolId: `S${value}`,
        count: 1,
        amount: [String(value)],
        quantize: "exact" as const,
      })),
      enumerationLimit,
    );
  async function openRun(run: Awaited<ReturnType<typeof createRun>>) {
    await page.evaluate(
      ({ owner, run }) => {
        localStorage.setItem(
          `emotiona:generation-results:${owner}`,
          JSON.stringify({ runs: [run], selected: null }),
        );
      },
      { owner, run },
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Quick start", exact: true })
      .click();
    await openStage(page, "Analyze");
    await page
      .getByRole("combobox", { name: "Run" })
      .selectOption({ index: 1 });
  }
  // Natural odds are known only when the enumeration covers all 40 stops.
  const unknown = await wideRun(1);
  await openRun(await wideRun(values.length));
  const menu = await openDraftMenu(page);
  await menu.getByRole("button", { name: "Preferences", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Studio preferences" })
    .getByRole("radio", { name: "High (4 dec.)", exact: true })
    .click();
  await page.keyboard.press("Escape");
  const navigation = page.getByRole("navigation", { name: "Analysis views" });
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });

  async function checkOverview() {
    await navigation.getByRole("button", { name: "Overview" }).click();
    // The card shares its row and keeps each high-precision figure on one line.
    if (!phone) await page.setViewportSize({ width: 1600, height: 900 });
    const panels = analyze.locator(".analysis-overview-panels > section");
    await expect(panels.nth(1)).toBeVisible();
    const ranges = await rect(panels.nth(0));
    const totals = await rect(panels.nth(1));
    if (phone) expect(totals.y).toBeGreaterThanOrEqual(ranges.bottom);
    else {
      expect(totals.x).toBeGreaterThanOrEqual(ranges.right);
      const lines = await panels
        .nth(1)
        .locator("th, td")
        .evaluateAll((cells) =>
          cells.map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            const rows = Array.from(range.getClientRects(), (box) =>
              Math.round(box.top + box.height / 2),
            );
            return Math.max(...rows) - Math.min(...rows) < 8
              ? ""
              : cell.textContent;
          }),
        );
      expect(lines.filter(Boolean)).toEqual([]);
      await expectNoPageScroll(page);
    }
  }
  await checkOverview();
  await openRun(unknown);
  await checkOverview();

  await navigation.getByRole("button", { name: "Distribution" }).click();
  const chart = analyze.getByRole("group", { name: "Exact payouts chart" });
  await expect(chart).toBeVisible();
  if (!phone) {
    await page.setViewportSize({ width: 1920, height: 1080 });
    const card = analyze.locator(".result-distribution");
    expect((await rect(card)).width).toBeGreaterThan(1100);
    expect(
      await card
        .locator(".result-chart-viewport")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeGreaterThan(0);
    await expectCappedRows(page, analyze.locator(".result-payout-card"));
  }

  await navigation.getByRole("button", { name: "Features" }).click();
  const features = analyze.locator('[data-tour="analyze-breakdown-features"]');
  await expect(features).toBeVisible();
  await expectCappedRows(page, features);

  // At 1280px the chip and controls wrap instead of squeezing the title.
  if (!phone) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await navigation.getByRole("button", { name: "Overview" }).click();
    const title = page.locator(".studio-shell-shead-title");
    expect((await rect(title)).width).toBeGreaterThanOrEqual(220);
  }
});
