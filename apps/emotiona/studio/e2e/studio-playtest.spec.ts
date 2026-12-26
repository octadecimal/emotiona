import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { linesAuthoringJson } from "../src/model/lines-draft";
import {
  orchardFreeSpins,
  orchardFreeSpinsTourSeedPrefix,
} from "../src/model/orchard-free-spins";
import { buildAllocationLedger } from "../src/model/lines-allocation";
import { feasibilityPlan } from "../src/runs/feasibility-client";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  playtestTrigger,
} from "./studio-panels";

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
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
}

async function openSession(page: Page) {
  if (isPhoneViewport(page))
    await page.getByRole("button", { name: "Session", exact: true }).click();
}
async function startAuto(page: Page) {
  if (isPhoneViewport(page))
    await page.getByRole("button", { name: "Auto", exact: true }).click();
  await page.getByRole("button", { name: "Auto 50" }).click();
}

// Hold the first real response until Stop is pressed, even with reduced motion.
async function stopAutoDuringSpin(page: Page, endpoint: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await startAuto(page);
    await page.getByRole("button", { name: /^Stop \(/u }).click();
  } finally {
    release();
  }
  await expect(page.getByText(/Spin #2 settled/u)).toBeVisible();
}

async function newSeed(page: Page) {
  if (isPhoneViewport(page))
    await page.getByRole("button", { name: "Stop rules and seed" }).click();
  await page.getByRole("button", { name: "New seed" }).click();
  // Let the closing popover restore focus before pressing Spin on the paused clock.
  if (isPhoneViewport(page)) await page.clock.runFor(1);
}

async function withSessionSeed(
  page: Page,
  byte: number,
  open: () => Promise<void>,
) {
  // Pin the random bytes used to create a Playtest session seed. The API still
  // receives the real showcase draft and generates the round normally.
  await page.evaluate((fill) => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (bytes) => {
      if (bytes instanceof Uint8Array && bytes.length === 16) {
        bytes.fill(fill);
        return bytes;
      }
      return random(bytes);
    };
  }, byte);
  try {
    await open();
    await expect(page.locator(".pt-reel-grid")).toHaveAttribute(
      "data-motion-beat",
      "idle",
    );
  } finally {
    await page.evaluate(() => {
      Reflect.deleteProperty(crypto, "getRandomValues");
    });
  }
}

async function openMotionStarter(
  page: Page,
  starter: string,
  seed: number,
  phone: boolean,
) {
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, phone ? "playtest-phone" : "playtest-desktop");
  await page.getByRole("button", { name: starter, exact: true }).click();
  await withSessionSeed(page, seed, () => playtestTrigger(page).click());
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1_000);
  return page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
}

async function reachClearBeat(page: Page, chain: number) {
  const pill = page.locator('.pt-beat-pill[data-beat="clear"]', {
    hasText: `Chain ${chain} · 2/3 Clear`,
  });
  for (let ticks = 0; ticks < 60 && (await pill.count()) === 0; ticks += 1) {
    await page.clock.runFor(40);
  }
  await expect(pill).toBeAttached();
}

test("Cascade Temple highlights base wins and accelerates gravity chains at 1× and 2×", async ({
  page,
}, info) => {
  const phone = info.project.name !== "desktop";
  // The first paid spin on this seed has three base-grid cascades.
  const playtest = await openMotionStarter(
    page,
    "Start Cascade Free Spins",
    220,
    phone,
  );
  const grid = playtest.locator(".pt-reel-grid");
  const spin = playtest.getByRole("button", { name: /^Spin ·/u });
  const motionPill = playtest.locator(".pt-beat-pill");
  const clear = grid.locator(".gm-anim-clear").first();
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        new URL(candidate.url()).pathname === "/api/studio/playtest/natural",
    ),
    spin.click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(grid).toHaveAttribute("data-motion-beat", "initial");
  await expect(grid.locator(".pt-reel-track").first()).toHaveCSS(
    "overflow",
    "hidden",
  );
  await page.clock.runFor(422);
  await expect(motionPill).toHaveText("Chain 1 · 1/3 Highlight");
  await expect(grid.locator(".is-win").first()).toBeAttached();
  await page.clock.runFor(320);
  await expect(motionPill).toHaveText("Chain 1 · 2/3 Clear");
  await expect(clear).toHaveCSS("animation-duration", "0.185s");
  await page.clock.runFor(185);
  await expect(grid.locator(".gm-anim-refill-glint").first()).toBeAttached();
  await expect(grid.getByText("DROP", { exact: true })).toHaveCount(0);
  await reachClearBeat(page, 3);
  await expect(clear).toHaveCSS("animation-duration", "0.155s");
  await page.clock.runFor(600);
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await withSessionSeed(page, 220, () => newSeed(page));
  await playtest.getByRole("button", { name: "2×", exact: true }).click();
  await spin.click();
  await expect(grid).toHaveAttribute("data-motion-beat", "initial");
  await reachClearBeat(page, 3);
  await expect(clear).toHaveCSS("animation-duration", "0.078s");
  await page.keyboard.press("Space");
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await expect(grid).toHaveAttribute("data-motion-beat", "idle");
  await expect(grid.locator('[class*="gm-anim-"]')).toHaveCount(0);
  await expect(page.getByLabel("Recent spins").getByRole("button")).toHaveCount(
    1,
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(phone ? 390 : 1280);
  if (phone)
    expect((await spin.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test("Prism Clusters animates mystery, collect and refill before reduced motion settles the active spin", async ({
  page,
}, info) => {
  const playtest = await openMotionStarter(
    page,
    "Start Cluster & Effects",
    1,
    info.project.name !== "desktop",
  );
  const grid = playtest.locator(".pt-reel-grid");
  const spin = playtest.getByRole("button", { name: /^Spin ·/u });
  await spin.click();
  await expect(grid).toHaveAttribute("data-motion-beat", "initial");
  await page.clock.runFor(422);
  await expect(grid.locator(".gm-anim-mystery").first()).toHaveCSS(
    "animation-name",
    "gmMysteryFlip",
  );
  await page.clock.runFor(520);
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();

  // Seed 4 collects a real coin and refills its empty slot on the first spin.
  await withSessionSeed(page, 4, () => newSeed(page));
  await spin.click();
  await expect(grid).toHaveAttribute("data-motion-beat", "initial");
  await page.clock.runFor(422);
  await expect(
    grid.locator('.gm-anim-collect[data-symbol="coin"]').first(),
  ).toBeAttached();
  await page.clock.runFor(520);
  await expect(
    grid.locator('.gm-anim-refill-glint[data-motion-kind="refill"]').first(),
  ).toBeAttached();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await expect(grid).toHaveAttribute("data-motion-beat", "idle");
  await expect(grid.locator('[class*="gm-anim-"]')).toHaveCount(0);
  await spin.click();
  await expect(playtest.getByText(/Spin #2 settled/u)).toBeVisible();
  await expect(grid).toHaveAttribute("data-motion-beat", "idle");
  await expect(grid.locator('[class*="gm-anim-"]')).toHaveCount(0);
});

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
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();

  // Defaults to Natural live draft, Final Pool disabled with no run, sound on by default, honest Natural expected n/a
  await expect(
    playtest.getByRole("button", { name: /^Natural( draft)?$/u }),
  ).toHaveAttribute("aria-pressed", "true");
  const unavailablePool = playtest.getByRole("button", {
    name: "Final pool",
    exact: true,
  });
  await expect(unavailablePool).toBeDisabled();
  const reason = "Generate a pool to unlock Final pool";
  await expect(unavailablePool).toHaveAccessibleDescription(reason);
  await playtest.getByRole("button", { name: /^Natural( draft)?$/u }).focus();
  await page.keyboard.press("Tab");
  await expect(unavailablePool).toBeFocused();
  await expect(playtest.getByRole("tooltip")).toHaveText(reason);
  await page.keyboard.press("Escape");
  await expect(playtest.getByRole("tooltip")).toBeHidden();
  await expect(
    playtest.getByRole("button", { name: /Sound on/u }),
  ).toHaveAttribute("aria-pressed", "true");

  const rail = page.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  await openSession(page);
  await rail.getByText("Session details").press("Space");
  await expect(rail.getByText("Natural expected unavailable")).toBeVisible();
  await expect(rail.locator(".pt-conv-expected")).toHaveCount(0);

  await closePhonePanelSheet(page);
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
  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();

  // Bankroll & ribbon updated for 1 paid spin
  const ribbon = page.getByLabel("Recent spins");
  await expect(ribbon.getByRole("button")).toHaveCount(1);

  if (isPhoneViewport(page)) {
    // A locator tap waits for the control to become enabled.
    await unavailablePool.scrollIntoViewIfNeeded();
    const box = await unavailablePool.boundingBox();
    if (!box) throw new Error("Final pool is off screen");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(unavailablePool).toBeFocused();
  } else await unavailablePool.hover();
  await expect(playtest.getByRole("tooltip")).toHaveText(reason);
  await expect(
    playtest.getByRole("button", { name: /^Natural( draft)?$/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(ribbon.getByRole("button")).toHaveCount(1);
  await stopAutoDuringSpin(page, "**/api/studio/playtest/natural");

  // Stop on Feature is enabled by default; Auto-Spin pauses on a Free Spins entry
  const tools = playtest.getByRole("button", { name: "Stop rules and seed" });
  if (isPhoneViewport(page)) await tools.click();
  await expect(playtest.getByLabel(/Stop on Feature/u)).toBeChecked();
  if (isPhoneViewport(page)) await tools.click();
  await startAuto(page);
  const paused = playtest.getByText(/Auto-Spin paused on Feature entry/u);
  if (!(await paused.isVisible().catch(() => false))) {
    try {
      await expect(paused).toBeVisible({ timeout: 20_000 });
    } catch {
      // Very rare 50-spin streak without a Star trigger (~0.4%): run one more batch
      await startAuto(page);
      await expect(paused).toBeVisible({ timeout: 20_000 });
    }
  }

  // Feature pill is visible in Recent Spins; click it to inspect its seeded-v1 trace
  const featurePill = ribbon.locator("button.pt-spin-pill.feat").last();
  await expect(featurePill).toBeVisible();
  await featurePill.click();

  await expect(
    rail.getByRole("tab", { name: "This spin", selected: true }),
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
    rail.getByRole("tab", { name: "Session", selected: true }),
  ).toBeVisible();
  const spins = await rail.locator(".pt-bk-stat strong").last().innerText();
  await closePhonePanelSheet(page);
  await openStage(page, "Game");
  await playtestTrigger(page).click();
  await openSession(page);
  await expect(rail.locator(".pt-bk-stat strong").last()).toHaveText(spins);
  await rail
    .getByRole("button", { name: "Reset session", exact: true })
    .click();
  await expect(rail.getByText("No spins yet")).toBeVisible();

  // Return through the six-stage navigation.
  await closePhonePanelSheet(page);
  await openStage(page, "Game");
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
  await openStage(page, "Generate");
  const completeButton = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${completeRun.id}"] button`)
    .first();
  await completeButton.click();
  await expect(completeButton).toHaveAttribute("aria-pressed", "true");
  await openStage(page, "Analyze");
  await expect(
    page
      .getByRole("region", { name: "Analyze", exact: true })
      .getByRole("heading", { name: "Payout ranges", exact: true }),
  ).toBeVisible({ timeout: 15_000 });

  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();

  // Complete Final Pool is selected by default with exact Expected 96.0% and 5 gold markers
  await expect(
    playtest.getByRole("button", { name: "Final pool", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const rail = page.getByRole("complementary", {
    name: "Playtest session telemetry",
  });
  await openSession(page);
  await rail.getByText("Session details").click();
  await expect(rail.getByText("Expected 96.0%")).toBeVisible();
  await expect(rail.getByText("Expected 35.0% hit")).toBeVisible();
  await expect(rail.locator(".pt-conv-expected")).toHaveCount(5);

  await closePhonePanelSheet(page);
  // Spin in Final Pool and inspect via the cabinet's "Inspect events" chip
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await playtest.getByRole("button", { name: "Inspect events" }).click();
  await expect(
    rail.getByRole("tab", { name: "This spin", selected: true }),
  ).toBeVisible();
  await expect(rail.getByText(/Final Pool · Seed/u)).toBeVisible();
  await expect(rail.getByText(/Pool #\d+/u)).toBeVisible();

  await closePhonePanelSheet(page);
  await playtest.getByRole("button", { name: "1×", exact: true }).click();
  await stopAutoDuringSpin(page, "**/api/generation/jobs/*/playtest");
  await expect(
    playtest.getByRole("button", { name: /^Spin ·/u }),
  ).toBeVisible();
  await expect(
    playtest.getByRole("button", {
      name: isPhoneViewport(page) ? "Auto" : "Auto 50",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    playtest.getByRole("button", { name: "Final pool" }),
  ).toHaveAttribute("aria-pressed", "true");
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
  const provisionalButton = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${provisionalRun.id}"] button`)
    .first();
  await provisionalButton.click();
  await expect(provisionalButton).toHaveAttribute("aria-pressed", "true");
  await playtestTrigger(page).click();
  await expect(playtest).toBeVisible();

  await expect(
    playtest.getByRole("button", { name: "Final pool", exact: true }),
  ).toBeDisabled();
  await expect(
    playtest.getByRole("button", { name: /^Natural( draft)?$/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(playtest.getByRole("status")).toContainText(
    /Final Pool unavailable:/u,
  );
  await expect(playtest.getByRole("status")).toContainText(
    /missing probability coverage/u,
  );
});

test("enforces 390px phone ergonomics, >=44px touch targets, 52px docked Spin button, and reduced-motion settlement", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "playtest-desktop" : "playtest-phone";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, owner);

  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await playtestTrigger(page).click();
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

  // Spin shares the fixed dock with Auto.
  const spinBox = await playtest
    .getByRole("button", { name: /Spin · 1×/u })
    .boundingBox();
  expect(spinBox).not.toBeNull();
  expect(spinBox!.height).toBe(52);
  expect(spinBox!.width).toBeGreaterThanOrEqual(250);
  expect(spinBox!.y + spinBox!.height).toBeLessThanOrEqual(844 - 64);

  await playtest.getByRole("button", { name: "Auto", exact: true }).click();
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
  expect(autoTops.size).toBe(3);
  await page.keyboard.press("Escape");

  // Segmented controls >= 44px touch targets
  for (const label of ["Natural", "Final pool", "Session", "Inspect events"]) {
    const box = await playtest
      .getByRole("button", { name: label, exact: true })
      .boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  // Instant settlement under prefers-reduced-motion: reduce (even at 1x speed)
  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await expect(
    playtest.getByRole("img", { name: "5 by 3 reel grid" }),
  ).toHaveAttribute("data-dropping", "false");
});

test("keeps the page at phone width when a win line is too long to fit @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, "playtest-phone");
  await page
    .getByRole("button", { name: "Start Cascade Free Spins", exact: true })
    .click();
  // The first spin on this seed reports a retrigger, a grid effect and a hard
  // stop, which together are wider than the screen.
  await withSessionSeed(page, 30, () => playtestTrigger(page).click());
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await playtest.getByRole("button", { name: /^Spin ·/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await expect(playtest.locator(".pt-outcome-chips")).toContainText(
    "hard stop at 10×",
  );
  // A wider page also widens the layout viewport, which moves every control.
  expect(
    await page.evaluate(() => [
      window.innerWidth,
      document.documentElement.scrollWidth,
    ]),
  ).toEqual([320, 320]);

  await playtest.getByRole("button", { name: "Inspect events" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("keeps cabinet and telemetry geometry rock-solid across idle, spinning, Free Spins, and settled states", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const phone = isPhoneViewport(page);
  const owner =
    testInfo.project.name === "desktop" ? "playtest-desktop" : "playtest-phone";
  if (phone) {
    await page.setViewportSize({ width: 390, height: 844 });
  } else {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, owner);

  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  await playtestTrigger(page).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => {
          const timing = animation.effect?.getTiming();
          return timing !== undefined && Number.isFinite(timing.iterations);
        })
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });

  const snapshotLayout = async () =>
    playtest.evaluate((root) => {
      const scrollY = window.scrollY;
      const box = (selector: string) => {
        const el =
          root.querySelector(selector) ?? document.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          y: Math.round(
            rect.top + (el.closest(".studio-shell-dock") ? 0 : scrollY),
          ),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      };
      return {
        cmdStrip: box(".pt-cmd-strip"),
        hud: box(".pt-cabinet-hud"),
        reels: box(".pt-reel-stage"),
        outcome: box(".pt-outcome-strip"),
        spin: box(".pt-spin-primary"),
        autoGroup: box(".pt-auto-group"),
        cabinet: box(".pt-cabinet"),
        rail: box(".pt-rail") ?? box(".pt-session-summary"),
        bankroll: box(".pt-bankroll-card"),
        chart: box(".pt-chart-box"),
        kpis: box(".pt-kpi-grid"),
        conv: box(".pt-conv-box"),
        ribbon: box(".pt-ribbon"),
      };
    });

  // 1. Capture idle geometry
  const idle = await snapshotLayout();
  expect(idle.hud).not.toBeNull();
  expect(idle.outcome).not.toBeNull();
  expect(idle.spin).not.toBeNull();
  expect(idle.autoGroup).not.toBeNull();
  expect(idle.cabinet).not.toBeNull();
  expect(idle.rail).not.toBeNull();
  expect(idle.spin?.height).toBe(phone ? 52 : 48);

  // 2. Run Auto-Spin at 2x speed until Free Spins triggers (animated, not reduced-motion!)
  await playtest.getByRole("button", { name: "2×", exact: true }).click();
  await startAuto(page);

  // Check geometry while Auto-Spin is actively running (Stop button shown)
  const stopBtn = playtest.getByRole("button", { name: /^Stop \(\d+\)$/u });
  await expect(stopBtn).toBeVisible();
  const duringAuto = await snapshotLayout();
  expect(duringAuto).toEqual(idle);

  // Wait for Free Spins HUD mode to appear (Skip feature visible!) and verify ZERO shift
  const skipBtn = playtest.getByRole("button", { name: "Skip feature" });
  const paused = playtest.getByText(/Auto-Spin paused on Feature entry/u);
  let capturedFeature = false;
  for (let attempt = 0; attempt < 2 && !capturedFeature; attempt++) {
    if (attempt > 0) {
      await startAuto(page);
    }
    try {
      await expect(skipBtn).toBeVisible({ timeout: 25_000 });
      const duringFeature = await snapshotLayout();
      expect(duringFeature).toEqual(idle);
      capturedFeature = true;
    } catch {
      if (await paused.isVisible().catch(() => false)) {
        break;
      }
    }
  }
  expect(capturedFeature).toBe(true);

  // Skip feature -> settles to final Free Spins state with chips + Inspect events enabled
  if (await skipBtn.isVisible().catch(() => false)) {
    await skipBtn.click();
  }
  await expect(paused).toBeVisible({ timeout: 10_000 });
  const settled = await snapshotLayout();
  expect(settled).toEqual(idle);

  // Desktop 1280x800 zero-scroll holds even after spins and populated ribbon
  if (!phone) {
    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.scrollHeight).toBeLessThanOrEqual(800);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(1280);
  }
});

test("focuses the reels on every entry, so Space spins and the key follows focus", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, phone ? "playtest-phone" : "playtest-desktop");
  await page.getByRole("button", { name: "Start Orchard Free Spins" }).click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  const reels = playtest.getByRole("group", { name: "Playtest reels" });
  const key = playtest.locator(".pt-spin-primary .pt-kbd");

  await playtestTrigger(page).click();
  await expect(reels).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Space");
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();

  if (!phone) {
    await expect(key).toBeVisible();
    const spin = playtest.locator(".pt-spin-primary");
    const width = (await spin.boundingBox())?.width;
    await playtest.getByRole("button", { name: "2×", exact: true }).focus();
    await expect(key).toBeHidden();
    expect((await spin.boundingBox())?.width).toBe(width);
    await spin.focus();
    await expect(key).toBeVisible();
  }

  // Closing and entering again, by the toggle and by P.
  await playtestTrigger(page).click();
  await expect(playtest).toBeHidden();
  await playtestTrigger(page).click();
  await expect(reels).toBeFocused();
  await playtestTrigger(page).click();
  await expect(playtest).toBeHidden();
  await page.keyboard.press("p");
  await expect(reels).toBeFocused();
  await page.keyboard.press("Space");
  await expect(playtest.getByText(/Spin #2 settled/u)).toBeVisible();
});
