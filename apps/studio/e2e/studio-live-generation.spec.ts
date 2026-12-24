import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  expectStageLoaded,
  expectUndoDisabled,
  isPhoneViewport,
  openSavedHistory,
  openStage,
  openUtilityPanel,
  redoDraft,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import { openTargetShape } from "./targets-controls";

const jobs = "/api/generation/jobs";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

function generationOwner(scenario: string, project: string) {
  return `generation-${scenario}-${project === "desktop" ? "desktop" : "phone"}`;
}

async function signIn(page: Page, username: string) {
  const response = await page.request.post("/api/auth/login", {
    headers: { Origin: new URL(page.url()).origin },
    data: { username, password: "test" },
  });
  expect(response.ok()).toBe(true);
}

async function openGenerate(page: Page, owner?: string) {
  await page.goto("/");
  if (owner) {
    await page.getByLabel("Username").fill(owner);
    await page.getByLabel("Password").fill("test");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await page.getByRole("button", { name: "Quick start" }).click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(
    page.getByRole("heading", { name: "Generate", exact: true }),
  ).toBeVisible();
  await expectStageLoaded(page);
  await expectUndoDisabled(page);
}

async function openRunRail(page: Page) {
  await expectStageLoaded(page);
  const presets = page.getByRole("group", { name: "Budget preset" });
  if (await presets.isVisible().catch(() => false)) return;
  const runTab = page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
    await expect(presets).toBeVisible();
    return;
  }
  const budgetBtn = page
    .getByRole("region", { name: "Live search" })
    .getByRole("button", { name: "Budget", exact: true });
  await expect(budgetBtn).toBeVisible({ timeout: 30_000 });
  await budgetBtn.click();
  await expect(presets).toBeVisible();
}

async function start(page: Page) {
  await openRunRail(page);
  const response = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === jobs && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  const submitted = await response;
  expect(submitted.status(), await submitted.text()).toBe(202);
  const job = (await submitted.json()) as { id: string; inputDigest: string };
  return job;
}

for (const entry of ["stage action", "Run tab"] as const) {
  test(`opens the first completed result in Analyze from the ${entry}`, async ({
    page,
  }, info) => {
    await openGenerate(page, generationOwner("history", info.project.name));
    const job = await start(page);
    const analyze = page.getByRole("button", {
      name: "Analyze result",
      exact: true,
    });
    await expect(analyze).toBeEnabled({ timeout: 30_000 });
    await closePhonePanelSheet(page);
    const saved = page
      .getByRole("region", { name: "Saved results" })
      .locator(`li[data-run-id="${job.id}"] button`)
      .first();
    await expect(saved).toHaveAttribute("aria-pressed", "false");
    if (entry === "stage action") {
      await analyze.click();
    } else {
      await openRunRail(page);
      await page
        .getByRole("button", { name: "Analyze selected result" })
        .click();
    }
    const report = page.getByRole("region", { name: "Analyze", exact: true });
    await expect(
      report.getByRole("heading", { name: "Payout ranges", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Run", exact: true }),
    ).toHaveValue(job.id);
  });
}

test("reopens a verified terminal result from History for its owner", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const owner = generationOwner("history", info.project.name);
  await openGenerate(page, owner);
  const job = await start(page);
  await closePhonePanelSheet(page);
  const library = page.getByRole("region", { name: "Saved results" });
  const resultRow = library
    .locator(`li[data-run-id="${job.id}"] button`)
    .first();
  await expect(resultRow).toBeVisible();

  // Leave the run without a game, as an older tab does, so it needs selecting.
  await page.route("**/api/games", (route) =>
    route.request().postData()?.includes('"linkRuns"')
      ? route.abort()
      : route.fallback(),
  );
  await saveDraft(page);
  // Simulate a browser with no remembered generation results or live job.
  await page.evaluate((owner) => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(`emotiona:studio:unlinked-runs:${owner}:`))
        localStorage.removeItem(key);
    localStorage.removeItem(`emotiona:generation-results:${owner}`);
    sessionStorage.removeItem(`emotiona:generation-live:${owner}`);
  }, owner);
  await page.reload();
  await expect(resultRow).toHaveAttribute("aria-pressed", "false");
  const draftMenu = await openSavedHistory(page, "Runs");
  const history = draftMenu.getByRole("region", { name: "Run history" });
  const summary = history
    .locator("details", { hasText: job.id })
    .locator("summary");
  await expect(summary).toHaveText(/^Account run · /u);
  await summary.click();
  const select = history.getByRole("button", { name: "Select verified run" });
  await expect(select).toBeVisible();
  const resultPath = `${jobs}/${job.id}/result`;
  await page.route(
    `**${resultPath}`,
    async (route) => {
      // Preserve the server's strong ETag while changing the artifact bytes.
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\n` });
    },
    { times: 1 },
  );
  await select.click();
  await expect(history.getByRole("alert")).toHaveText(
    "Run evidence failed verification.",
  );
  await select.click();
  await closeDraftMenu(page);
  await expect(resultRow).toHaveAttribute("aria-pressed", "true");
  await openRunRail(page);
  await expect(page.getByText("Retained / limit")).toBeVisible();
  await closePhonePanelSheet(page);
  await openStage(page, "Analyze");
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(
    analyze.getByRole("heading", { name: "Payout ranges", exact: true }),
  ).toBeVisible();
  await openUtilityPanel(page, "Inspector");
  const rangeInspector = utilityPanel(page, "Range inspector");
  await rangeInspector.getByRole("tab", { name: "Run details" }).click();
  await expect(rangeInspector.getByRole("code")).toHaveText([job.id]);
  await closePhonePanelSheet(page);
  await expect(
    analyze.getByRole("region", { name: /^(Sessions|Convergence)$/u }),
  ).toHaveCount(0);

  await signIn(page, "studio-guest");
  expect((await page.request.get(resultPath)).status()).toBe(404);
  await openGenerate(page);
  await expect(library).toContainText("Completed and short searches");
  await expect(resultRow).toHaveCount(0);
});

test("opens and extends a real short result with independently verified artifact identities", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const owner = generationOwner("artifacts", info.project.name);
  const storageKey = `emotiona:generation-results:${owner}`;
  await openGenerate(page, owner);
  await openRunRail(page);
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  const job = await start(page);
  await closePhonePanelSheet(page);
  const library = page.getByRole("region", { name: "Saved results" });
  const saved = library.locator(`li[data-run-id="${job.id}"] button`).first();
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const [input, result] = await Promise.all([
    page.request.get(`${jobs}/${job.id}/input`),
    page.request.get(`${jobs}/${job.id}/result`),
  ]);
  expect(input.ok()).toBe(true);
  expect(result.ok()).toBe(true);
  const inputTag = input.headers().etag?.slice(1, -1);
  expect(inputTag).toMatch(/^[a-f0-9]{64}$/u);
  expect(inputTag).not.toBe(job.inputDigest);
  const savedRun = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { runs: unknown[] }).runs[0] : null;
  }, storageKey);
  expect(savedRun).toMatchObject({
    id: job.id,
    inputDigest: inputTag,
    resultDigest: result.headers().etag?.slice(1, -1),
  });

  await page.reload();
  await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512");
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await openRunRail(page);
  await expect(page.getByText("Retained / limit")).toBeVisible();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Extend budget" }).click();
  const extension = page.waitForResponse(
    (res) => new URL(res.url()).pathname === `${jobs}/${job.id}/extend`,
  );
  await page
    .getByRole("button", { name: "Extend search", exact: true })
    .click();
  const followed = await extension;
  expect(followed.status(), await followed.text()).toBe(202);
  expect(await followed.json()).toMatchObject({ cursor: 512, seedCount: 1024 });
  await expect(page.getByTestId("live-cursor")).toHaveText("1,024 / 1,024", {
    timeout: 15_000,
  });
  await closePhonePanelSheet(page);
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

  // The status digest is owner/job-bound and must never stand in for the
  // digest of the canonical input artifact. Apply the change in the new page
  // before the selection provider can read or persist its saved references.
  await page.addInitScript(
    ({ id, inputDigest, key }) => {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
        runs: Array<{ id: string; inputDigest: string }>;
        selected: string;
      };
      localStorage.setItem(
        key,
        JSON.stringify({
          ...stored,
          runs: stored.runs.map((run) =>
            run.id === id ? { ...run, inputDigest } : run,
          ),
        }),
      );
    },
    { ...job, key: storageKey },
  );
  await page.reload();
  await closePhonePanelSheet(page);
  await expect(saved).toHaveAttribute("aria-pressed", "false");
  await saved.click();
  await expect(library.getByRole("alert")).toHaveText(
    "This saved result no longer matches its generation job.",
  );
  await expect(saved).toHaveAttribute("aria-pressed", "false");
});

test("seeks while discovery continues and pauses the owner job without publishing stale progress", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const owner = generationOwner(
    info.retry ? "pause-retry" : "pause",
    info.project.name,
  );
  await openGenerate(page, owner);
  await openRunRail(page);
  await page.getByRole("button", { name: "Thorough" }).click();
  const dir = process.env.EMOTIONA_DATA_DIR;
  if (!dir || !process.env.EMOTIONA_E2E_AUTH_FILE)
    throw new Error("Expected disposable E2E data.");
  const db = new DatabaseSync(join(dir, "accounts.sqlite3"), {
    timeout: 5_000,
  });
  let gatedJob: string | undefined;
  let ended = false;
  let holdAfter: number | undefined;
  let heldCursor: number | undefined;
  // Keep an old job's progress reply pending through pause and replacement.
  let release: () => void = () => undefined;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  let delivered: () => void = () => undefined;
  const lateResponse = new Promise<void>((done) => {
    delivered = done;
  });
  try {
    await page.route(
      `**${jobs}`,
      async (route) => {
        const input: unknown = route.request().postDataJSON();
        if (
          !input ||
          typeof input !== "object" ||
          !("id" in input) ||
          typeof input.id !== "string" ||
          !/^[a-f0-9]{32}$/u.test(input.id)
        )
          throw new Error("Expected a generation job ID.");
        const id = input.id;
        // Park the worker at each committed checkpoint in the disposable DB.
        // Releasing this lease admits one batch. The UI reads real artifacts
        // and sends its own pause and cancel requests to the live API.
        db.exec(`
        CREATE TRIGGER e2e_checkpoint_${id}
        AFTER UPDATE OF cursor ON generation_jobs
        WHEN NEW.id = '${id}' AND NEW.state = 'running'
          AND NEW.cursor > OLD.cursor AND NEW.cursor < NEW.seed_count
        BEGIN
          UPDATE generation_jobs SET lease_until = unixepoch() + 120 WHERE id = NEW.id;
        END
      `);
        gatedJob = id;
        await page.route(`**${jobs}/${id}/progress`, async (progress) => {
          const response = await progress.fetch();
          if (
            holdAfter !== undefined &&
            heldCursor === undefined &&
            response.ok()
          ) {
            const { pool } = (await response.json()) as {
              pool: { searched: number };
            };
            if (pool.searched > holdAfter) {
              heldCursor = pool.searched;
              await delayed;
              // Changing jobs can abort this request before the stale reply arrives.
              await progress.fulfill({ response }).catch(() => undefined);
              delivered();
              return;
            }
          }
          await progress.fulfill({ response }).catch(() => undefined);
        });
        await route.continue();
      },
      { times: 1 },
    );

    const job = await start(page);
    await closePhonePanelSheet(page);
    expect(gatedJob).toBe(job.id);
    const nextBatch = () => {
      const released = db
        .prepare(
          "UPDATE generation_jobs SET lease_until = NULL WHERE id = ? AND lease_until > unixepoch()",
        )
        .run(job.id);
      expect(released.changes).toBe(1);
    };
    const seek = page.getByRole("slider", { name: "Discovery position" });
    const recorded = page.getByTestId("recorded-cursor");
    await expect(recorded).toHaveText(/^[1-9][\d,]* seeds searched$/u);
    // Replay a real retained round while the worker holds the first checkpoint.
    const vessels = page.locator(".generation-buckets button");
    await vessels.first().click();
    const seeds = page.getByRole("group", { name: "Latest kept seeds" });
    await expect(seeds.getByRole("button").first()).toContainText("Base 0×");
    const replay = page.getByRole("button", { name: /^Replay seed #/ });
    const ordinal = Number((await replay.innerText()).split("#")[1]);
    const trace = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        `${jobs}/${job.id}/trace/${ordinal}`,
    );
    await replay.click();
    expect((await trace).ok()).toBe(true);
    await expect(page.locator(".generation-replay h4")).toHaveText(
      "Seed #" + String(ordinal).padStart(5, "0"),
    );
    await closePhonePanelSheet(page);
    await vessels.nth(1).click();
    await expect(page.locator(".generation-replay")).toHaveCount(0);
    await closePhonePanelSheet(page);
    const first = await recorded.innerText();
    nextBatch();
    await expect(recorded).not.toHaveText(first);
    const second = Number.parseInt(
      (await recorded.innerText()).replaceAll(",", ""),
      10,
    );
    await expect(seek).toBeEnabled();
    await seek.press("Home");
    const earlier = await recorded.innerText();
    holdAfter = second;
    nextBatch();
    await expect.poll(() => heldCursor, { timeout: 10_000 }).toBeDefined();
    const liveCursor = await page.getByTestId("live-cursor").textContent();
    expect(
      Number(liveCursor?.split(" / ")[0]?.replaceAll(",", "")),
    ).toBeGreaterThan(Number(earlier.split(" ")[0]?.replaceAll(",", "")));
    await expect(recorded).toHaveText(earlier);
    await page
      .getByRole("button", {
        name: isPhoneViewport(page) ? "Pause search" : "Pause",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("region", { name: "Live search" }).getByRole("status"),
    ).toContainText("Job paused");
    const paused = await page.request.get(`${jobs}/${job.id}`);
    expect(await paused.json()).toMatchObject({
      state: "paused",
      cursor: heldCursor,
    });
    await expect(recorded).toHaveText(earlier);
    await page.getByRole("button", { name: "End search" }).click();
    await openRunRail(page);
    await expect(
      page.getByRole("button", { name: "Start search", exact: true }),
    ).toBeVisible();
    ended = true;
    await page
      .getByRole("group", { name: "Budget preset" })
      .getByRole("button", { name: "Preview", exact: true })
      .click();
    const next = await start(page);
    await closePhonePanelSheet(page);
    expect(next.id).not.toBe(job.id);
    await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512");
    release();
    await lateResponse;
    await expect(
      page.getByRole("region", { name: "Live search" }),
    ).toContainText(next.id.slice(0, 8));
    await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512");
    await expect(recorded).toHaveText("512 seeds searched");
  } finally {
    release();
    try {
      await page.unrouteAll({ behavior: "wait" });
      if (gatedJob && !ended) {
        await page.request.post(`${jobs}/${gatedJob}/cancel`, {
          headers: { Origin: new URL(page.url()).origin },
          data: { owner },
        });
      }
    } finally {
      if (gatedJob) db.exec(`DROP TRIGGER e2e_checkpoint_${gatedJob}`);
      db.close();
    }
  }
});

test("keeps status available when a Thorough checkpoint waits for a worker slot", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await openGenerate(page, generationOwner("slots", info.project.name));
  await openRunRail(page);
  await page.getByRole("button", { name: "Thorough" }).click();

  await page.route(
    `**${jobs}/*/progress`,
    async (route) => {
      await route.fulfill({
        status: 429,
        json: {
          error: {
            code: "job_capacity",
            message: "Generation capacity has been reached.",
            path: "worker_slots",
          },
        },
      });
    },
    { times: 1 },
  );
  const job = await start(page);
  const status = page
    .getByRole("region", { name: "Live search" })
    .getByRole("status");
  await expect(status).toContainText(
    "Waiting for a worker slot to read progress",
  );
  await expect(status).not.toContainText("Reconnecting");
  expect((await page.request.get(`${jobs}/${job.id}`)).ok()).toBe(true);
  await expect(
    page.getByRole("region", { name: "Recorded discovery" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(status).not.toContainText("Waiting for a worker slot");
});

test("keeps the owner reconnect pointer on foreign-session 404 and stops on invalid evidence", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const owner = generationOwner("reconnect", info.project.name);
  await openGenerate(page, owner);
  await openRunRail(page);
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  const job = await start(page);
  const slot = `emotiona:generation-live:${owner}`;
  const stored = await page.evaluate(
    (key) => sessionStorage.getItem(key),
    slot,
  );
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("region", { name: "Saved results" })
      .locator(`li[data-run-id="${job.id}"] button`)
      .first(),
  ).toBeVisible({ timeout: 15_000 });
  await openStage(page, "Targets");

  await page.route(
    `**${jobs}/${job.id}`,
    async (route) => {
      await signIn(page, "studio-guest");
      await route.continue();
    },
    { times: 1 },
  );
  const denied = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${jobs}/${job.id}` &&
      response.status() === 404,
  );
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await denied;
  const live = page.getByRole("region", { name: "Live search" });
  await expect(live.getByRole("alert")).toHaveText(
    `Sign back in as ${owner} to reconnect.`,
    { timeout: 15_000 },
  );
  await expect(page.getByTestId("live-cursor")).toHaveCount(0);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), slot)).toBe(
    stored,
  );

  await signIn(page, owner);
  await live.getByRole("button", { name: "Reconnect" }).click();
  await expect(page.getByTestId("live-cursor")).toHaveText("512 / 512", {
    timeout: 15_000,
  });
  await openStage(page, "Targets");
  await page.route(
    `**${jobs}/${job.id}`,
    (route) => route.fulfill({ json: { id: job.id, state: "unrecognized" } }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(live.getByRole("alert")).toHaveText(
    "Studio received invalid generation evidence.",
  );
  await expect(live.getByRole("status")).toHaveText("Updates stopped");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), slot)).toBe(
    stored,
  );
});

test("runs >4,096 seeds with slim progress, per-bucket saturation, and downstream inspection", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const owner = generationOwner("scale", info.project.name);
  await openGenerate(page, owner);
  // Check the idle dock and the desktop progress headline before launching.
  if (isPhoneViewport(page)) {
    const phoneLaunch = page.locator(".studio-shell-dock");
    await expect(phoneLaunch).toBeVisible();
    const launchBtnBoxes = await phoneLaunch
      .locator("button")
      .evaluateAll((buttons) =>
        buttons.map((button) =>
          Math.round(button.getBoundingClientRect().height),
        ),
      );
    for (const h of launchBtnBoxes) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
    await openRunRail(page);
  } else {
    const originalViewport = page.viewportSize();
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      const idleScroll = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        viewH: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        viewW: window.innerWidth,
      }));
      await expect(
        page
          .locator(".studio-shell-actions")
          .getByRole("button", { name: "Start search" }),
      ).toBeInViewport();
      expect(idleScroll.scrollW).toBeLessThanOrEqual(idleScroll.viewW);
    }
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Standard", exact: true })
    .click();
  await expect(page.getByLabel("Seed limit", { exact: true })).toHaveValue(
    "10000",
  );
  await expect(page.getByLabel("Retained seed limit")).toHaveValue("2048");

  const slimReports: Array<{
    settings: { retentionPolicy?: string };
    weightPins?: unknown;
    diversityFits?: unknown;
    pool: {
      searched: number;
      buckets: Array<{
        outcomes?: unknown;
        patternSharePerSeed?: unknown;
        seedShares?: unknown;
        retentionCap?: number;
        saturated?: boolean;
      }>;
      recentSeeds?: Array<{ ordinal: number; kept: boolean; reason: string }>;
    };
  }> = [];
  await page.route(`**${jobs}/*/progress`, async (route) => {
    const response = await route.fetch();
    if (response.ok()) {
      slimReports.push((await response.json()) as (typeof slimReports)[number]);
    }
    await route.fulfill({ response });
  });

  const job = await start(page);
  await closePhonePanelSheet(page);
  await expect(page.getByTestId("live-cursor")).toHaveText("10,000 / 10,000", {
    timeout: 30_000,
  });
  const library = page.getByRole("region", { name: "Saved results" });
  const saved = library.locator(`li[data-run-id="${job.id}"] button`).first();
  await expect(saved).toBeVisible({ timeout: 30_000 });
  await openRunRail(page);
  await expect(page.getByText("Retained / limit")).toBeVisible();
  await expect(
    page
      .locator(".generation-rail-body")
      .getByText(/\/ 2,048/u)
      .first(),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  expect(slimReports.length).toBeGreaterThan(0);
  for (const progress of slimReports) {
    expect(progress.settings.retentionPolicy).toBe("per-bucket");
    expect(progress.weightPins).toBeUndefined();
    expect(progress.diversityFits).toBeUndefined();
    for (const bucket of progress.pool.buckets) {
      expect(bucket.outcomes).toBeUndefined();
      expect(bucket.patternSharePerSeed).toBeUndefined();
      expect(bucket.seedShares).toBeUndefined();
      expect(bucket.retentionCap).toBeGreaterThan(0);
    }
    if (progress.pool.searched > 0) {
      expect(progress.pool.recentSeeds?.length).toBeGreaterThan(0);
    }
  }
  const finalProgress = (await (
    await page.request.get(`${jobs}/${job.id}/progress`)
  ).json()) as {
    pool: {
      buckets: Array<{ outcomes?: unknown }>;
      recentSeeds?: Array<{ ordinal: number; kept: boolean; reason: string }>;
    };
  };
  expect(finalProgress.pool.recentSeeds?.length).toBe(48);
  for (const bucket of finalProgress.pool.buckets) {
    expect(bucket.outcomes).toBeUndefined();
  }
  const terminalResult = (await (
    await page.request.get(`${jobs}/${job.id}/result`)
  ).json()) as {
    pool: {
      recentSeeds?: Array<{ ordinal: number; kept: boolean; reason: string }>;
    };
  };
  expect(terminalResult.pool.recentSeeds?.length).toBe(48);
  const terminalJob = (await (
    await page.request.get(`${jobs}/${job.id}`)
  ).json()) as { roundsPerSecond?: number };
  expect(terminalJob.roundsPerSecond).toBeGreaterThan(0);

  const discovery = page.getByRole("region", { name: "Recorded discovery" });
  const matrixCard = page.getByRole("region", {
    name: "Live seed decision matrix",
  });
  const telemetryCard = page.getByRole("region", {
    name: "Telemetry and discovery curve",
  });
  await expect(matrixCard).toBeVisible();
  await expect(telemetryCard).toBeVisible();
  await expect(
    matrixCard.getByRole("heading", { name: "Seed stream" }),
  ).toBeVisible();
  await expect(matrixCard.locator(".generation-s-cell")).toHaveCount(48);
  await matrixCard.locator(".generation-s-cell").first().click();
  await expect(matrixCard.locator(".generation-s-cell.is-sel")).toHaveCount(1);

  await expect(
    telemetryCard.getByRole("heading", { name: "Discovery curve" }),
  ).toBeVisible();
  await telemetryCard.getByRole("button", { name: "Missing" }).click();
  await expect(
    telemetryCard.getByRole("button", { name: "Missing" }),
  ).toHaveAttribute("aria-pressed", "true");
  await telemetryCard.getByRole("button", { name: "Keep %" }).click();
  await expect(
    telemetryCard.getByRole("button", { name: "Keep %" }),
  ).toHaveAttribute("aria-pressed", "true");
  await telemetryCard.getByRole("button", { name: "Retained" }).click();
  await expect(
    telemetryCard.getByRole("button", { name: "Retained" }),
  ).toHaveAttribute("aria-pressed", "true");

  // Up to 6 vessels stay on a single row on desktop and 320px narrow-phone.
  const vesselButtons = discovery.locator(".generation-buckets button");
  const vesselCount = await vesselButtons.count();
  expect(vesselCount).toBeGreaterThanOrEqual(2);
  expect(vesselCount).toBeLessThanOrEqual(6);
  const vesselTops = await vesselButtons.evaluateAll((buttons) =>
    buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
  );
  expect(new Set(vesselTops).size).toBe(1);

  await expect(
    discovery.getByRole("button", { name: /No win.*Full/u }),
  ).toBeVisible();
  if (!isPhoneViewport(page)) {
    const cmdBox = await page
      .getByRole("region", { name: "Live search" })
      .boundingBox();
    const runBox = await discovery.boundingBox();
    const bentoBox = await page.locator(".generation-bento").boundingBox();
    expect(cmdBox).not.toBeNull();
    expect(runBox).not.toBeNull();
    expect(bentoBox).not.toBeNull();
    expect(cmdBox!.y).toBeLessThan(runBox!.y);
    expect(runBox!.y).toBeLessThan(bentoBox!.y);
    await expect(discovery.locator(".generation-vessel").first()).toHaveCSS(
      "height",
      "176px",
    );
    const viewport = page.viewportSize();
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      const dims = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        viewH: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        viewW: window.innerWidth,
      }));
      await expect(page.locator(".studio-shell-actions")).toBeInViewport();
      expect(dims.scrollW).toBeLessThanOrEqual(dims.viewW);
    }
    if (viewport) await page.setViewportSize(viewport);
  } else {
    const vcrHeights = await page
      .locator(".generation-vcr button")
      .evaluateAll((buttons) =>
        buttons.map((button) =>
          Math.round(button.getBoundingClientRect().height),
        ),
      );
    for (const h of vcrHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }
  }
  await expect(
    page.locator(".generation-playback .generation-m-tick").first(),
  ).toBeVisible();
  await discovery.getByRole("button", { name: /No win/u }).click();
  const bucketInspector = utilityPanel(page, "Bucket inspector");
  await expect(bucketInspector).toBeVisible();
  await expect(bucketInspector.getByText(/\/ [\d,]+ cap/u)).toBeVisible();
  await expect(
    bucketInspector.locator(".generation-div-list .generation-mini i").first(),
  ).toBeVisible();
  await expect(
    bucketInspector.getByRole("button", { name: "View target →" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

  await closePhonePanelSheet(page);
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await openRunRail(page);
  await page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Weights" })
    .click();
  const weightsPanel = utilityPanel(page, "Pattern weights");
  await expect(weightsPanel).toBeVisible();
  const inspector = page.getByRole("region", {
    name: "Payout weight inspector",
  });
  await expect(
    inspector.getByRole("heading", { name: "Exact payouts" }),
  ).toBeVisible({ timeout: 15_000 });
  await inspector.getByRole("button", { name: "0× payout" }).click();
  await expect(
    inspector.getByRole("heading", { name: "Pattern weights" }),
  ).toBeVisible();
  await expect(weightsPanel.getByText("Pool impact")).toBeVisible();
  await closePhonePanelSheet(page);

  // Verify stage-switch non-bleed: leaving Generate restores Targets data-stage attribute.
  await openStage(page, "Targets");
  await expect(page.locator("main.studio-preview")).toHaveAttribute(
    "data-stage",
    "targets",
  );

  await openStage(page, "Analyze");
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(
    analyze.getByRole("heading", { name: "Payout ranges", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await openUtilityPanel(page, "Inspector");
  const rangeInspector = utilityPanel(page, "Range inspector");
  await rangeInspector.getByRole("tab", { name: "Run details" }).click();
  await expect(
    rangeInspector.getByText(/retained from 10,000 searched/u),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  await openStage(page, "Export");
  await expect(page.getByRole("heading", { name: "Checks" })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Package", exact: true }).click();
  await page
    .getByRole("group", { name: "Package files" })
    .getByRole("button", { name: /manifest\.json/u })
    .click();
  await expect(page.locator(".studio-export-code")).toContainText(
    '"version": 8',
  );
});

test("extends a retained_outcomes saturated shortfall by raising retained outcomes", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const owner = generationOwner("saturation", info.project.name);
  await openGenerate(page, owner);
  const id = Array.from({ length: 32 }, (_, index) =>
    ((index + (info.project.name === "desktop" ? 1 : 7)) % 16).toString(16),
  ).join("");
  const submitted = await page.evaluate(
    async ({ jobs, owner, id }) => {
      const response = await fetch(jobs, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: 1,
          driver: "lines-generation-v1",
          owner,
          id,
          draft: {
            version: 1,
            evaluatorVersion: 1,
            streamVersion: 1,
            id: "two-patterns",
            modeId: "base",
            modes: [
              {
                id: "base",
                symbols: ["A", "B"],
                strips: [
                  ["A"],
                  ["A"],
                  ["A"],
                  ["A"],
                  Array.from({ length: 4096 }, (_, index) =>
                    index === 4095 ? "B" : "A",
                  ),
                ],
                lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
                awards: [
                  {
                    symbolId: "A",
                    count: 4,
                    amount: ["2"],
                    quantize: "exact",
                  },
                  {
                    symbolId: "A",
                    count: 5,
                    amount: ["2"],
                    quantize: "exact",
                  },
                ],
              },
            ],
          },
          plan: {
            cap: "4000000",
            exacts: [
              {
                payout: "2000000",
                probability: { numerator: "1", denominator: "1" },
                minima: { grids: 2 },
              },
            ],
            ranges: [],
          },
          settings: {
            seedPrefix: Array<number>(24).fill(0),
            seedBudget: 1000,
            maxRetained: 400,
            evidenceSeeds: 0,
            enumerationLimit: 16,
            retentionPolicy: "per-bucket",
          },
        }),
      });
      return {
        status: response.status,
        body: (await response.json()) as { inputDigest: string },
      };
    },
    { jobs, owner, id },
  );
  expect(submitted.status).toBe(202);
  await expect
    .poll(
      async () =>
        (
          (await (await page.request.get(`${jobs}/${id}`)).json()) as {
            state: string;
          }
        ).state,
    )
    .toBe("failed");
  const initialJob = (await (
    await page.request.get(`${jobs}/${id}`)
  ).json()) as {
    failure: string;
    cursor: number;
  };
  expect(initialJob.failure).toBe("retained_outcomes");
  expect(initialJob.cursor).toBe(400);

  await page.evaluate(
    ({ owner, id, inputDigest }) => {
      sessionStorage.setItem(
        `emotiona:generation-live:${owner}`,
        JSON.stringify({ id, seconds: 60, inputDigest }),
      );
    },
    { owner, id, inputDigest: submitted.body.inputDigest },
  );
  await page.reload();
  const live = page.getByRole("region", { name: "Live search" });
  await expect(live).toContainText(
    "All positive payout buckets reached their retention caps before diversity minima were met.",
  );
  await expect(
    page.getByRole("region", { name: "Recorded discovery" }),
  ).toContainText("All buckets saturated");

  await live.getByRole("button", { name: "Extend budget" }).click();
  await expect(
    page.getByText(/Raise the retained seed limit to continue/u),
  ).toBeVisible();
  const extendButton = page.getByRole("button", {
    name: "Extend search",
    exact: true,
  });
  await expect(extendButton).toBeEnabled();
  await page.getByLabel("Retained seed limit").fill("400");
  await page.getByLabel("Seed limit", { exact: true }).fill("10000");
  await expect(extendButton).toBeDisabled();

  await page.getByLabel("Retained seed limit").fill("10000");
  await expect(extendButton).toBeEnabled();
  await extendButton.click();
  await expect(live.getByRole("status")).toContainText("Search complete", {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("region", { name: "Recorded discovery" }),
  ).toContainText("Quotas filled");
});

test("marks a finished result as earlier until the draft matches it again", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await openGenerate(page, generationOwner("history", info.project.name));
  await saveDraft(page);
  const job = await start(page);
  await closePhonePanelSheet(page);
  const badge = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${job.id}"] .ui-chip`);
  const header = page.locator(
    isPhoneViewport(page) ? ".studio-shell-dock" : ".studio-shell-actions",
  );
  const analyze = header.getByRole("button", { name: "Analyze result" });
  const again = header.getByRole("button", { name: "Search again" });
  const matching = async () => {
    await expect(badge).toHaveText("Matching result", { timeout: 30_000 });
    await expect(analyze).toBeEnabled();
    if (!isPhoneViewport(page)) await expect(again).toBeEnabled();
  };
  const earlier = async () => {
    await expect(badge).toHaveText("Earlier version");
    await expect(again).toBeEnabled();
    if (isPhoneViewport(page)) await expect(analyze).toHaveCount(0);
  };
  await matching();

  await openStage(page, "Targets");
  const shape = await openTargetShape(page);
  await shape
    .getByRole("group", { name: "Volatility profiles" })
    .getByRole("button", { name: /^High/u })
    .click();
  await closePhonePanelSheet(page);
  await openStage(page, "Generate");
  await earlier();

  await undoDraft(page);
  await matching();
  await redoDraft(page);
  await earlier();

  const resubmitted = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === jobs && res.request().method() === "POST",
  );
  await again.click();
  const next = (await (await resubmitted).json()) as { id: string };
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("region", { name: "Saved results" })
      .locator(`li[data-run-id="${next.id}"] .ui-chip`),
  ).toHaveText(/^(Matching result|Shortfall)$/u, { timeout: 30_000 });
});
