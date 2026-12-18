import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { linesAuthoringJson } from "../src/studio-preview/lines-draft";
import {
  orchardFreeSpins,
  orchardFreeSpinsTourSeedPrefix,
} from "../src/studio-preview/orchard-free-spins";
import { buildAllocationLedger } from "../src/targets/lines-allocation";
import { feasibilityPlan } from "../src/targets/feasibility-client";
import { isPhoneViewport, openStage } from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

interface SeededRun {
  readonly id: string;
  readonly inputDigest: string;
  readonly resultDigest: string;
}

async function signIn(page: Page, owner: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
}

async function createOrchardRun(
  page: Page,
  owner: string,
  options: {
    readonly seedBudget: number;
    readonly maxRetained: number;
    readonly retentionPolicy: "per-bucket" | "global-limit";
  },
): Promise<SeededRun> {
  const id = randomBytes(16).toString("hex");
  const url = `/api/generation/jobs/${id}`;
  const draft = JSON.parse(linesAuthoringJson(orchardFreeSpins)) as Record<
    string,
    unknown
  >;
  const ledger = buildAllocationLedger(orchardFreeSpins.targets);
  const plan = feasibilityPlan(ledger);

  const created = await page.request.post("/api/generation/jobs", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft,
      plan,
      settings: {
        seedPrefix: [...orchardFreeSpinsTourSeedPrefix],
        seedBudget: options.seedBudget,
        evidenceSeeds: Math.min(64, options.seedBudget),
        enumerationLimit: 10_000,
        maxRetained: options.maxRetained,
        retentionPolicy: options.retentionPolicy,
      },
    },
  });
  expect(created.status(), await created.text()).toBe(202);

  await expect
    .poll(async () => (await page.request.get(`${url}/result`)).status(), {
      timeout: 30_000,
    })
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

test("plays Natural live draft from Game, runs manual + Auto-Spin Stop-on-Feature, and inspects seeded-v1 traces", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "playtest-desktop" : "playtest-phone";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, owner);

  // Open Orchard Free Spins -> starts in Game stage
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  // Launch Interactive Playtest from Game
  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();

  // Defaults to Natural live draft, Final Pool disabled with no run, honest Natural expected n/a
  await expect(
    playtest.getByRole("button", { name: "Natural", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    playtest.getByRole("button", { name: "Final Pool", exact: true }),
  ).toBeDisabled();

  const rail = playtest.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  await expect(rail.getByText("Natural expected unavailable")).toBeVisible();
  await expect(rail.locator(".pt-conv-expected")).toHaveCount(0);

  // Desktop 1280x800 zero-scroll check
  if (!isPhoneViewport(page)) {
    await page.setViewportSize({ width: 1280, height: 800 });
    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollHeight).toBeLessThanOrEqual(800);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(1280);
  }

  // Switch to Turbo and run 1 manual spin
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await playtest.getByRole("button", { name: /SPIN · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();

  // Bankroll & ribbon updated for 1 paid spin
  const ribbon = rail.getByLabel("Recent spins");
  await expect(ribbon.getByRole("button")).toHaveCount(1);

  // Stop on Feature is enabled by default; Auto-Spin pauses on a Free Spins entry
  await expect(playtest.getByLabel(/Stop on Feature/u)).toBeChecked();
  await playtest.getByRole("button", { name: "Auto 50" }).click();
  const paused = playtest.getByText(/Auto-Spin paused on Feature entry/u);
  if (!(await paused.isVisible().catch(() => false))) {
    try {
      await expect(paused).toBeVisible({ timeout: 20_000 });
    } catch {
      // Very rare 50-spin streak without a Star trigger (~0.4%): run one more batch
      await playtest.getByRole("button", { name: "Auto 50" }).click();
      await expect(paused).toBeVisible({ timeout: 20_000 });
    }
  }

  // Feature pill is visible in Recent Spins; click it to inspect its seeded-v1 trace
  const featurePill = ribbon.locator("button.pt-spin-pill.feat").last();
  await expect(featurePill).toBeVisible();
  await featurePill.click();

  await expect(
    rail.getByRole("heading", { name: "Spin Inspector" }),
  ).toBeVisible();
  await expect(rail.getByText(/Natural draw/u)).toBeVisible();
  const eventsList = rail.getByRole("list", { name: "Seeded round events" });
  await expect(
    eventsList.getByRole("button", { name: /Feature entered/u }),
  ).toBeVisible();

  // Select a variable-set event to confirm RoundPlayer scope projection
  await eventsList
    .getByRole("button", { name: /State change/u })
    .first()
    .click();
  const detail = rail.getByLabel("Selected event state");
  await expect(detail.getByText(/feature state/i)).toBeVisible();

  // Return to live session and reset cleanly
  await rail.getByRole("button", { name: "← Back to live session" }).click();
  await expect(
    rail.getByRole("heading", { name: "Session Feel" }),
  ).toBeVisible();
  await rail.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(rail.getByText("No spins yet")).toBeVisible();

  // Return to Game stage via ← Back to Game
  await page.getByRole("button", { name: "← Back to Game" }).click();
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
});

test("defaults to Final Pool from Analyze with Expected markers, pool provenance, and disables incomplete pools", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "playtest-desktop" : "playtest-phone";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, owner);

  // Create one complete 512-seed Orchard Free Spins run and one provisional 2-seed run
  const [completeRun, provisionalRun] = await Promise.all([
    createOrchardRun(page, owner, {
      seedBudget: 512,
      maxRetained: 512,
      retentionPolicy: "per-bucket",
    }),
    createOrchardRun(page, owner, {
      seedBudget: 2,
      maxRetained: 2,
      retentionPolicy: "global-limit",
    }),
  ]);

  // Select complete run in localStorage and launch Playtest from Analyze
  await page.evaluate(
    ({ owner, runs, selected }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs, selected }),
      );
    },
    {
      owner,
      runs: [completeRun, provisionalRun],
      selected: completeRun.id,
    },
  );
  await page.reload();
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await openStage(page, "Analyze");
  await expect(
    page
      .getByRole("region", { name: "Analyze", exact: true })
      .getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();

  // Complete Final Pool is selected by default with exact Expected 96.0% and 5 gold markers
  await expect(
    playtest.getByRole("button", { name: "Final Pool", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const rail = playtest.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  await expect(rail.getByText("Expected 96.0%")).toBeVisible();
  await expect(rail.getByText("Expected 35.0% hit")).toBeVisible();
  await expect(rail.locator(".pt-conv-expected")).toHaveCount(5);

  // Spin in Final Pool and inspect via the cabinet's "Inspect events →" chip
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await playtest.getByRole("button", { name: /SPIN · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await playtest.getByRole("button", { name: "Inspect events →" }).click();
  await expect(
    rail.getByRole("heading", { name: "Spin Inspector" }),
  ).toBeVisible();
  await expect(rail.getByText(/Final Pool · Seed/u)).toBeVisible();
  await expect(rail.getByText(/Pool #\d+/u)).toBeVisible();

  // Now select the provisional run and verify Final Pool is disabled with exact missing coverage notice
  await page.evaluate(
    ({ owner, runs, selected }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs, selected }),
      );
    },
    {
      owner,
      runs: [provisionalRun, completeRun],
      selected: provisionalRun.id,
    },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await openStage(page, "Generate");
  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  await expect(playtest).toBeVisible();

  await expect(
    playtest.getByRole("button", { name: "Final Pool", exact: true }),
  ).toBeDisabled();
  await expect(
    playtest.getByRole("button", { name: "Natural", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(playtest.getByRole("status")).toContainText(
    /Final Pool unavailable:/u,
  );
  await expect(playtest.getByRole("status")).toContainText(
    /missing probability coverage/u,
  );
});

test("enforces 390px phone ergonomics, >=44px touch targets, 46px thumb Spin button, and reduced-motion settlement", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "playtest-desktop" : "playtest-phone";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, owner);

  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();

  // 6-tab phone bottom toolbar preserved
  const stageNav = page.getByRole("navigation", { name: "Studio stages" });
  await expect(stageNav.getByRole("button")).toHaveCount(6);

  // Horizontal fit at 390px
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(390);

  // Full-width >=46px Spin button
  const spinBox = await playtest
    .getByRole("button", { name: /SPIN · 1×/u })
    .boundingBox();
  expect(spinBox).not.toBeNull();
  expect(spinBox!.height).toBeGreaterThanOrEqual(46);
  expect(spinBox!.width).toBeGreaterThanOrEqual(300);

  // 3-column Auto grid with >=44px touch targets on a single row
  const autoBoxes = await Promise.all(
    ["Auto 10", "Auto 25", "Auto 50"].map((label) =>
      playtest.getByRole("button", { name: label }).boundingBox(),
    ),
  );
  for (const box of autoBoxes) {
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const autoTops = new Set(autoBoxes.map((b) => Math.round(b!.y)));
  expect(autoTops.size).toBe(1);

  // Segmented controls >= 44px touch targets
  for (const label of ["Natural", "Final Pool", "Session", "Inspect Spin"]) {
    const box = await playtest
      .getByRole("button", { name: label, exact: true })
      .boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  // Instant settlement under prefers-reduced-motion: reduce (even at 1x speed)
  await playtest.getByRole("button", { name: /SPIN · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await expect(
    playtest.getByRole("img", { name: "5 by 3 reel grid" }),
  ).toHaveAttribute("data-dropping", "false");
});
