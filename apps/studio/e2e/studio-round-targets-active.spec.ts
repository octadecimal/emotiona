import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { decodeLinesDraft } from "../src/model/lines-draft";
import { orchardLines } from "../src/model/lines-starter";
import {
  encodeEditor,
  operationId,
  revisionDefinition,
} from "../src/games/revision-client";
import { fraction } from "../src/round-contract/allocation-fraction";
import { share } from "../src/model/live-mix-starter";
import {
  closePhonePanelSheet,
  expectStageLoaded,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import {
  openFeatureContributions,
  setMaximumReturnPolicy,
} from "./targets-controls";

function scatter(id: string, symbol: string, count: number, amount: string) {
  return {
    id,
    kind: "scatter",
    direction: "left-to-right",
    minimum: count,
    priority: 0,
    exclusive: false,
    overlap: true,
    within: "highest",
    symbols: [symbol],
    awards: [{ count, amount }],
  };
}

async function saveAttainableGame(page: Page, featureAward = "3000000") {
  // Five adjacent Stars enter one 3× feature spin. Five adjacent Cherries
  // instead pay 2× on the paid spin. Mixed triples pay zero.
  const draft = decodeLinesDraft({
    ...orchardLines,
    strips: [
      [...Array<string>(5).fill("star"), ...Array<string>(5).fill("cherry")],
      ["lemon"],
      ["lemon"],
      ["lemon"],
      ["lemon"],
    ],
    lines: [],
    awards: [],
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        scatter("base-pay", "cherry", 3, "2000000"),
        scatter("feature-pay", "diamond", 15, featureAward),
      ],
    },
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 1,
      retriggerSpins: 1,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    featureWeights: orchardLines.symbols.map(({ id }) => [
      id,
      id === "diamond" ? 1 : 0,
    ]),
    targets: {
      cap: 10_000_000n,
      zero: { share: share(fraction(65n, 100n), "locked") },
      ranges: [
        {
          lower: 1n,
          upper: 10_000_000n,
          share: share(fraction(35n, 100n), "locked"),
          exacts: [
            { payout: 2_000_000n, share: share(fraction(9n, 35n)) },
            { payout: 3_000_000n, share: share(fraction(26n, 35n)) },
          ],
          remainder: { share: share(fraction(0n)) },
        },
      ],
    },
  });
  const origin = new URL(page.url()).origin;
  const contextReply = await page.request.get("/api/games");
  const { context } = (await contextReply.json()) as { context: string };
  const send = (operation: object) =>
    page.request.post("/api/games", {
      headers: { Origin: origin },
      data: { version: 1, context, operation },
    });
  const created = await send({
    type: "create",
    operationId: operationId(),
    title: "Attainable Free Spins",
    visibility: "private",
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { gameId } = (await created.json()) as { gameId: string };
  const saved = await send({
    type: "saveVersionedDraft",
    operationId: operationId(),
    gameId,
    expectedDraftVersion: 0,
    definition: await revisionDefinition(draft),
    editor: encodeEditor(draft),
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  return gameId;
}

async function replaySeeds(page: Page, seeds?: string) {
  const panel = page.getByRole("region", { name: "Round check" });
  const phone = isPhoneViewport(page);
  if (phone)
    await panel.getByRole("button", { name: /^(Enter|Edit) seeds$/u }).click();
  const fields = phone ? utilityPanel(page, "Inspector") : panel;
  if (seeds !== undefined)
    await fields
      .getByRole("textbox", { name: "Seeds", exact: true })
      .fill(seeds);
  await fields
    .getByRole("button", {
      name: seeds === undefined ? "Use run seeds" : "Replay seeds",
      exact: true,
    })
    .click();
  await closePhonePanelSheet(page);
}

test("keeps excluded rounds and above-range natural returns out of target reconciliation", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  const gameId = await saveAttainableGame(page, "12000000");
  await page.goto("/?studio-preview=game&studio-draft=" + gameId);
  await openStage(page, "Targets");
  await setMaximumReturnPolicy(page, "pool-exclusion");
  const panel = await openFeatureContributions(page);
  const selection = Array.from({ length: 16 }, (_, i) => i).join(", ");
  await replaySeeds(page, selection);
  const observed = panel.getByText(
    /rounds? excluded by the maximum return policy/u,
  );
  await expect(observed).toContainText("Largest excluded raw award 12×");
  const excluded = Number((await observed.textContent())?.match(/^\d+/u)?.[0]);
  expect(excluded).toBeGreaterThan(0);
  await expect(
    panel.getByText("Missing payout coverage in the replayed seeds."),
  ).toBeVisible();
  await expect(
    panel.getByText(/rounds? exceed.*the planned payout range/u),
  ).toHaveCount(0);

  await setMaximumReturnPolicy(page, "natural-limit");
  await openFeatureContributions(page);
  await expect(observed).toHaveCount(0);
  await expect(panel.getByText(/Showing replays at/u)).toHaveCount(0);
  await replaySeeds(page, selection);
  await expect(
    panel.getByText(new RegExp(`^${excluded} rounds? exceed`)),
  ).toBeVisible();
  await expect(panel.getByText(/above the planned cap/u)).toBeVisible();
  await expect(
    panel.getByText(/reconcile exactly on these seeds/u),
  ).toHaveCount(0);

  await page.route(
    "**/api/studio/seeded-round",
    async (route) => {
      const response = await route.fetch();
      const data = (await response.json()) as Record<string, unknown>;
      delete data.maximumReturn;
      await route.fulfill({ response, json: data });
    },
    { times: 1 },
  );
  await replaySeeds(page, "0");
  await expect(panel.getByRole("alert")).toHaveText(
    /Round execution does not match the requested maximum return policy/u,
  );
});

test("replays an attainable editable Free Spins mix from a verified selected generation run", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  const gameId = await saveAttainableGame(page);
  await page.goto("/?studio-preview=game&studio-draft=" + gameId);
  await page
    .getByRole("button", { name: "Features", exact: true })
    .click({ timeout: 10_000 });
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Retrigger/u })
    .click();
  const retriggerInspector = await openUtilityPanel(page, "Inspector");
  await retriggerInspector
    .getByRole("radiogroup", { name: "Retrigger threshold presets" })
    .getByRole("radio", { name: "4", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await openStage(page, "Targets");

  const panel = await openFeatureContributions(page);
  await replaySeeds(page, "0");
  await expect(
    panel.getByText("Missing payout coverage in the replayed seeds."),
  ).toBeVisible();
  const targets = page.getByRole("region", { name: "Round targets" });
  await targets
    .getByRole("button", { name: "Add target", exact: true })
    .click();
  await page.getByLabel("Target metric").selectOption("visits");
  await page.getByLabel("Target value").fill("26");
  await page
    .getByRole("button", { name: "Apply target to planned mix" })
    .click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Continue to Generate" }).click();

  const jobs = "/api/generation/jobs";
  const jobResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs &&
      response.request().method() === "POST",
  );
  const payoutCheck = page.getByRole("checkbox", {
    name: "Search payout targets only",
  });
  if (!(await payoutCheck.isVisible().catch(() => false))) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await payoutCheck.check();
  await page.getByRole("button", { name: "Start payout-only search" }).click();
  const submitted = await jobResponse;
  expect(submitted.status(), await submitted.text()).toBe(202);
  const { id } = (await submitted.json()) as { id: string };
  const inspectorViews = page.getByRole("group", { name: "Inspector views" });
  if (!(await inspectorViews.isVisible().catch(() => false))) {
    await openUtilityPanel(page, "Inspector");
  }
  await inspectorViews.getByRole("button", { name: "Run" }).click();
  const saved = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", { name: "Result " + id.slice(0, 8) });
  await saved.click({ timeout: 30_000 });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await closePhonePanelSheet(page);
  await openStage(page, "Targets");
  await openFeatureContributions(page);
  await replaySeeds(page);
  await expect(
    panel.getByText(/reconcile exactly on these seeds/),
  ).toBeVisible();
  await expect(
    panel.locator('dl[aria-label="Complete-round metrics"] dd'),
  ).toHaveText(["18", "78", "26%", "3×", "0", "1.7784"]);
  await panel.getByRole("button", { name: /^Below 10×/u }).click();
  const payouts = isPhoneViewport(page)
    ? utilityPanel(page, "Inspector")
    : panel;
  await payouts.getByRole("button", { name: /^exactly 3×/u }).click();
  const payout = utilityPanel(page, "Inspector");
  await expect(
    payout.getByRole("heading", { name: "3× payout" }),
  ).toBeVisible();
  await expect(
    payout.locator("summary").filter({ hasText: /^Free Spins wins only/u }),
  ).toBeVisible();
  if (isPhoneViewport(page)) {
    await payout.getByRole("button", { name: "Back to Below 10×" }).click();
    await expect(
      payout.getByRole("button", { name: /^exactly 2×/u }),
    ).toBeVisible();
  } else {
    await panel
      .getByRole("textbox", { name: "Seeds", exact: true })
      .fill("0, 1");
    await expect(
      payout.getByText("Replay seeds to inspect a payout."),
    ).toBeVisible();
  }
  await closePhonePanelSheet(page);

  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await page.getByRole("button", { name: "Extend budget" }).click();
  const extend = page.getByRole("button", {
    name: "Extend payout-only search",
  });
  await expect(extend).toBeDisabled();
  const consent = page.getByRole("checkbox", {
    name: "Extend the frozen payout search only",
  });
  await consent.check();
  await expect(extend).toBeEnabled();
  await closePhonePanelSheet(page);
  await openStage(page, "Targets");
  await openFeatureContributions(page);
  await targets
    .getByRole("button", { name: "Add target", exact: true })
    .click();
  await page.getByLabel("Target metric").selectOption("extensions");
  await page.getByLabel("Target value").fill("0");
  await page
    .getByRole("button", { name: "Apply target to planned mix" })
    .click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expectStageLoaded(page);
  if (!(await consent.isVisible().catch(() => false))) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await expect(consent).not.toBeChecked();
  await expect(extend).toBeDisabled();
  await consent.check();
  const extension = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${jobs}/${id}/extend`,
  );
  await extend.click();
  const extended = await extension;
  expect(extended.status(), await extended.text()).toBe(202);

  await closePhonePanelSheet(page);
  await openStage(page, "Targets");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await openFeatureContributions(page);
  await expect(targets.getByText("2 of 16", { exact: true })).toBeVisible();
  await expect(panel.getByText(/Showing replays at/)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("uses the actual features for contribution editing, history, and saved drafts", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Start Pocket Lines", exact: true })
    .click();
  await openStage(page, "Targets");
  await openFeatureContributions(page);
  const contributions = page.getByRole("region", {
    name: "Feature contributions",
  });
  await expect(contributions.getByRole("button")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Apply feature target" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Add a feature", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Enable Free Spins", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Enable Hold & Spin", exact: true })
    .click();
  await openStage(page, "Targets");
  await openFeatureContributions(page);
  const feature = contributions.getByRole("button", { name: /^All features/u });
  await expect(contributions.getByRole("button")).toHaveCount(2);
  await expect(
    contributions.getByText("Free Spins", { exact: true }),
  ).toBeVisible();
  await expect(
    contributions.getByText("Hold & Spin", { exact: true }),
  ).toBeVisible();
  await feature.click();
  await page.getByLabel("One entry per N rounds").fill("20");
  await page.getByLabel("Mean feature award ×").fill("5");
  await page
    .getByRole("button", { name: "Apply feature target", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await expect(feature).toContainText("25");
  await undoDraft(page);
  await expect(feature).toContainText("No target");
  await redoDraft(page);
  await expect(feature).toContainText("25");
  await saveDraft(page);
  await page.reload();
  await openStage(page, "Targets");
  await openFeatureContributions(page);
  await expect(feature).toContainText("25");
  await expect(
    page.getByRole("region", { name: "Round targets" }).getByText("1 of 16"),
  ).toBeVisible();
});
