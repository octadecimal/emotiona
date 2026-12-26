import { openFeatureContributions, openTargetShape } from "./targets-controls";
import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validGameId } from "../src/games/ids";
import {
  closePhonePanelSheet,
  confirmCandidatePayoutWarning,
  expectStageLoaded,
  gameMenuTrigger,
  isPhoneViewport,
  openSavedHistory,
  openStage,
  saveDraft,
  selectSweepSetting,
  undoDraft,
  utilityPanel,
} from "./studio-panels";
import { openTourPopover } from "./tour-steps";

const jobs = "/api/generation/jobs";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function fitsViewport(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

async function startAndPause(page: Page) {
  const data = process.env.EMOTIONA_DATA_DIR;
  if (!data || !process.env.EMOTIONA_E2E_AUTH_FILE)
    throw new Error("Expected disposable E2E data.");
  const db = new DatabaseSync(join(data, "accounts.sqlite3"), {
    timeout: 5000,
  });
  let id: string | undefined;
  try {
    await page.route(
      `**${jobs}`,
      async (route) => {
        const wire: unknown = route.request().postDataJSON();
        if (
          !wire ||
          typeof wire !== "object" ||
          !("id" in wire) ||
          typeof wire.id !== "string" ||
          !/^[a-f0-9]{32}$/u.test(wire.id)
        )
          throw new Error("Expected a generation job ID.");
        id = wire.id;
        // Let the real worker commit its first batch, then leave time for the UI
        // to pause the job. Resume uses the production checkpoint and worker.
        db.exec(`CREATE TRIGGER workflow_${id}
        AFTER UPDATE OF cursor ON generation_jobs
        WHEN NEW.id = '${id}' AND NEW.state = 'running'
          AND OLD.cursor = 0 AND NEW.cursor > 0 AND NEW.cursor < NEW.seed_count
        BEGIN
          UPDATE generation_jobs SET lease_until = unixepoch() + 120 WHERE id = NEW.id;
        END`);
        await route.continue();
      },
      { times: 1 },
    );
    await button(page, "Start payout-only search").click();
    await closePhonePanelSheet(page);
    const live = page.getByRole("region", { name: "Live search" });
    await expect(live.getByTestId("live-cursor")).toHaveText(
      /^[1-9][\d,]* \/ 4,288$/u,
    );
    if (!id) throw new Error("Expected the submitted job ID.");
    await button(
      page,
      isPhoneViewport(page) ? "Pause search" : "Pause",
    ).click();
    await expect(live.getByRole("status")).toContainText("Job paused");
    const before = await page.request.get(`${jobs}/${id}`);
    expect(await before.json()).toMatchObject({
      id,
      state: "paused",
      cursor: expect.any(Number),
    });
    await page.reload();
    await expect(live).toContainText(id.slice(0, 8));
    await expect(live.getByRole("status")).toContainText("Job paused");
    await button(
      page,
      isPhoneViewport(page) ? "Resume search" : "Resume",
    ).click();
    await closePhonePanelSheet(page);
    const savedRegion = page.getByRole("region", { name: "Saved results" });
    const result = savedRegion
      .locator(`li[data-run-id="${id}"] button`)
      .first();
    await expect(result).toBeVisible({ timeout: 30_000 });
    await result.click();
    await expect(result).toHaveAttribute("aria-pressed", "true");
    return id;
  } finally {
    if (id) db.exec(`DROP TRIGGER IF EXISTS workflow_${id}`);
    db.close();
  }
}

test.use({
  actionTimeout: 15_000,
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

test("fits, forks, resumes, sweeps and exports the original feature run", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.goto("/studio/1");
  await page
    .getByLabel("Username")
    .fill(
      info.project.name === "desktop" ? "workflow-desktop" : "workflow-phone",
    );
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await button(page, "Start Pocket Free Spins").click();
  const gameTours = await openTourPopover(page);
  await expect(
    gameTours.getByRole("button", { name: "Start Overview tour" }),
  ).toBeEnabled();
  await gameTours.getByRole("button", { name: "All tours" }).click();
  await expect(
    gameTours.getByRole("button", { name: "Overview tour Current" }),
  ).toHaveAttribute("aria-current", "location");
  await fitsViewport(page);
  await page.keyboard.press("Escape");
  await expect(
    isPhoneViewport(page) ? gameMenuTrigger(page) : button(page, "Tour"),
  ).toBeFocused();

  await button(page, "Features").click();
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Free Spins/u })
    .click();
  await button(page, "Override with cell weights").click();
  await closePhonePanelSheet(page);
  const hash = page.getByLabel("Math hash");
  await expect(hash).toHaveText(/^[a-f0-9]{64}$/u);
  const originalHash = (await hash.textContent()) ?? "";
  await page
    .getByRole("tablist", { name: "Feature views" })
    .getByRole("tab", { name: "Test", exact: true })
    .click();
  await button(page, "Run seeded round").click();
  const player = page.getByRole("region", { name: "Natural round" });
  const playerStream = player.getByLabel("Event stream");
  const firstReveal = playerStream
    .getByRole("option", { name: /Grid revealed/u })
    .first();
  await playerStream.selectOption(
    (await firstReveal.getAttribute("value")) ?? "",
  );
  const playedGrid = player.getByRole("table", { name: "Visible grid" });
  await expect(playedGrid).toBeVisible();
  expect(
    await playedGrid.evaluate(
      (element) => getComputedStyle(element).animationName,
    ),
  ).toBe("none");
  await button(page, "Continue to Targets").click();
  await openFeatureContributions(page);
  await page
    .getByRole("region", { name: "Round targets" })
    .getByRole("button", { name: "Add target", exact: true })
    .click();
  await page.getByLabel("Target metric").selectOption("visits");
  await page.getByLabel("Target value").fill("1");
  await button(page, "Apply target to planned mix").click();
  await closePhonePanelSheet(page);
  await saveDraft(page);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  const originalGame = new URL(page.url()).searchParams.get("studio-draft");
  expect(validGameId(originalGame)).toBe(true);

  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Optimize", exact: true })
    .click();
  if (isPhoneViewport(page)) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  await page.getByRole("radio", { name: "Step search" }).click();
  await page
    .getByLabel("Step search scope")
    .selectOption("feature-distribution");
  await page.getByLabel("Distribution symbol").selectOption("cherry");
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();
  await expect(
    page
      .locator(
        '[data-tour="optimize-candidates"] button.studio-fit-row-trigger',
      )
      .first(),
  ).toBeVisible();
  if (isPhoneViewport(page)) {
    await page
      .locator(
        '[data-tour="optimize-candidates"] button.studio-fit-row-trigger',
      )
      .first()
      .click();
  }
  await expect(page.getByText("Cherry · Free Spins cell weight")).toBeVisible();
  await page.locator('[data-tour="optimize-apply"]').click();
  await confirmCandidatePayoutWarning(page);
  await closePhonePanelSheet(page);
  await expect(button(page, "Continue to Generate")).toBeVisible();
  await button(page, "Undo fit").click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await fitsViewport(page);

  await expect(button(page, "Apply Candidate A")).toBeVisible();
  if (isPhoneViewport(page)) {
    const trigger = button(page, "Stage actions");
    const menu = page.getByRole("dialog", { name: "Stage actions" });
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
  }
  await button(page, "Skip to Generate").click();
  await expectStageLoaded(page);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get("studio-draft")).toBe(
    originalGame,
  );
  if (!isPhoneViewport(page)) {
    const budget = page
      .locator(".studio-shell-actions")
      .getByRole("button", { name: "Budget", exact: true });
    await expect(budget).toHaveCSS("border-top-color", "rgb(54, 69, 87)");
  }
  const generateTours = await openTourPopover(page);
  await generateTours.getByRole("button", { name: "All tours" }).click();
  await expect(
    generateTours.getByRole("button", { name: "Generate tour Current" }),
  ).toHaveAttribute("aria-current", "location");
  await page.keyboard.press("Escape");
  if (isPhoneViewport(page)) {
    await page
      .locator(".studio-shell-dock")
      .getByRole("button", { name: "Review payout-only launch" })
      .click();
    await expect(
      page.getByLabel("Search payout targets only"),
    ).not.toBeChecked();
    await expect(button(page, "Start payout-only search")).toBeDisabled();
  }
  await button(page, "Custom").click();
  await page.getByLabel("Seed limit", { exact: true }).fill("4288");
  await page.getByLabel("Retained seed limit").fill("4288");
  await expect(button(page, "Start payout-only search")).toBeDisabled();
  await page.getByLabel("Search payout targets only").check();
  const id = await startAndPause(page);
  const artifacts = async () => {
    return Promise.all(
      ["input", "result"].map(async (kind) => {
        const response = await page.request.get(`${jobs}/${id}/${kind}`);
        expect(response.ok()).toBe(true);
        expect(response.headers().etag).toMatch(/^"[a-f0-9]{64}"$/u);
        return { etag: response.headers().etag, body: await response.text() };
      }),
    );
  };
  const frozen = await artifacts();
  expect(frozen[0]?.body).toContain(originalHash);
  await button(page, "Analyze result").click();
  await closePhonePanelSheet(page);
  const analysis = page.getByRole("navigation", { name: "Analysis views" });
  await analysis.getByRole("button", { name: "Features", exact: true }).click();
  await page
    .getByRole("region", { name: "Features", exact: true })
    .getByRole("button", { name: /^Free Spins/u })
    .click();
  const recorded = utilityPanel(page, "Features");
  await expect(
    recorded.getByRole("heading", { name: "Free Spins", exact: true }),
  ).toBeVisible();
  await recorded
    .getByRole("button", { name: /^Inspect feature entry event/u })
    .first()
    .click();
  await expect(
    recorded.getByRole("heading", { name: "Feature entered" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await fitsViewport(page);

  const historyMenu = await openSavedHistory(page, "Revisions");
  await historyMenu.getByLabel("Revision name").fill("Original feature game");
  await historyMenu.getByRole("button", { name: "Name revision" }).click();
  await expect(
    historyMenu.getByRole("button", {
      name: /^Original feature game ?Version/u,
    }),
  ).toHaveAttribute("aria-expanded", "true");
  await historyMenu.getByLabel("Fork name").fill("Feature sweep fork");
  await historyMenu.getByRole("button", { name: "Fork revision" }).click();
  await expect(
    page.getByText("Feature sweep fork", { exact: true }),
  ).toBeVisible();
  const fork = new URL(page.url()).searchParams.get("studio-draft");
  expect(validGameId(fork)).toBe(true);
  expect(fork).not.toBe(originalGame);

  await openStage(page, "Analyze");
  await analysis.getByRole("button", { name: "Parameter sweep" }).click();
  const sweep = page.getByRole("region", { name: "Parameter Sweep" });
  await sweep
    .getByRole("combobox", { name: "Parameter", exact: true })
    .selectOption({ label: "Cherry · 3 matches" });
  await selectSweepSetting(page, sweep, "Seeds per point", "256");
  await sweep
    .getByRole("group", { name: "Points", exact: true })
    .getByRole("button", { name: "3", exact: true })
    .click();
  await sweep.getByLabel(/Lower bound/u).fill("0.5");
  await sweep.getByLabel(/Upper bound/u).fill("1.5");
  await expect(button(page, "Run sweep")).toBeDisabled();
  await sweep
    .getByLabel("Sweep payout targets only for this draft revision")
    .check();
  await expect(
    sweep.getByText(/768 search seeds across 3 jobs/u),
  ).toBeVisible();
  await button(page, "Run sweep").click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 30_000 },
  );
  await expect(
    sweep
      .getByRole("table", { name: "Sensitivity comparison" })
      .locator("[data-state=succeeded]"),
  ).toHaveCount(3);
  await sweep.getByRole("button", { name: "Upper 1.5×", exact: true }).click();
  await closePhonePanelSheet(page);
  await button(page, "Adopt 1.5×").click();
  await expect(
    sweep.getByText("Adopted 1.5×. Use Undo to restore the draft."),
  ).toBeVisible();
  await saveDraft(page);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await fitsViewport(page);

  await page.getByLabel("Run", { exact: true }).selectOption(id);
  await analysis.getByRole("button", { name: "Overview", exact: true }).click();
  await button(page, "Review for export").click();
  await page.reload();
  const exportRun = page.getByLabel("Generation run");
  if ((await exportRun.inputValue()) !== id) {
    await exportRun.selectOption(id);
  }
  await expect(exportRun).toHaveValue(id);
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(page.getByText("Math changed since this run")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("studio-draft")).toBe(fork);
  await button(page, "Round replay").click();
  const stream = page.getByRole("group", { name: "Event stream" });
  const position = page.getByRole("slider", { name: "Event position" });
  await position.press("Home");
  await position.press("ArrowRight");
  await expect(position).toHaveValue("1");
  await stream
    .getByRole("button", { name: /Grid revealed/u })
    .first()
    .click();
  await closePhonePanelSheet(page);
  const grid = page.getByRole("table", { name: "Revealed grid" });
  await expect(grid).toBeVisible();
  await fitsViewport(page);
  const board = page.locator(".studio-export-grid");
  const height = (await board.boundingBox())?.height;
  await position.press("Home");
  await expect(page.getByText("No grid yet")).toBeVisible();
  await expect(page.getByText(/reveals the next one\./u)).toBeVisible();
  expect((await board.boundingBox())?.height).toBeCloseTo(height ?? 0, 0);
  await stream
    .getByRole("button", { name: /Grid revealed/u })
    .first()
    .click();
  await closePhonePanelSheet(page);

  const roundLabel = await page
    .getByRole("button", { name: /^Round #/u })
    .innerText();
  const match = /#(\d+)/u.exec(roundLabel)?.[1];
  if (!match) throw new Error("Expected a retained round number");
  const ordinal = String(Number(match));
  await button(page, "Readiness").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    button(page, "Verify and download").click(),
  ]);
  await closePhonePanelSheet(page);
  const path = info.outputPath("original.tar");
  await download.saveAs(path);
  const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
  if (!consumer) throw new Error("Expected the built Rust package consumer.");
  const reopened = spawnSync(consumer, ["--run", path, ordinal], {
    encoding: "utf8",
  });
  expect(reopened.status, reopened.error?.message ?? reopened.stderr).toBe(0);
  expect(reopened.stdout).toContain(`Run ${id} (Verified)`);
  expect(reopened.stdout).toContain("Mean gross return 24/25 times wager");
  const trace = await page.request.get(`${jobs}/${id}/trace/${ordinal}`);
  expect(trace.ok()).toBe(true);
  expect(
    JSON.parse(reopened.stdout.slice(reopened.stdout.indexOf("\n{"))),
  ).toEqual(await trace.json());
  expect(await artifacts()).toEqual(frozen);

  // The explicit stage in a saved link takes precedence over remembered Analyze.
  await page.goto(`/studio/1?studio-draft=${originalGame}&studio-preview=game`);
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();
  await button(page, "Features").click();
  await expect(hash).toHaveText(originalHash);
});

test("marks each stage with what the open game can prove", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const stage = (name: string) =>
    page
      .getByRole("navigation", { name: "Studio stages" })
      .getByRole("button", { name, exact: true });
  const says = async (marks: Readonly<Record<string, string>>) => {
    for (const [name, text] of Object.entries(marks))
      await expect(stage(name)).toHaveAccessibleDescription(text);
  };
  const gameDone = "Done: the game is valid";
  const targetsDone = "Done: the payout mix adds up";
  const applied = "Done: candidate applied";
  const matches = "Done: the result matches this game";
  const notApplied = "Optional: no candidate applied in this session";
  const locked = "Generate or select a result first";

  await page.goto("/studio/1");
  await page
    .getByLabel("Username")
    .fill(
      info.project.name === "desktop" ? "workflow-desktop" : "workflow-phone",
    );
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await button(page, "Quick start").click();
  await expectStageLoaded(page);
  // Quick start opens on Targets, which passes Game and nothing else.
  await says({ Game: gameDone, Targets: "" });
  await says({ Optimize: "Optional", Generate: "" });
  await says({ Analyze: locked, Export: locked });

  await openStage(page, "Generate");
  await says({ Game: gameDone, Targets: targetsDone, Optimize: notApplied });

  await openStage(page, "Optimize");
  await says({ Optimize: "Optional", Generate: "" });
  if (isPhoneViewport(page))
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  await page.getByRole("radio", { name: "Step search" }).click();
  await page.getByLabel("Step search scope").selectOption("arrangement");
  await closePhonePanelSheet(page);
  await page.locator('[data-tour="optimize-run"]').click();
  const candidate = page
    .locator('[data-tour="optimize-candidates"] button.studio-fit-row-trigger')
    .first();
  await expect(candidate).toBeVisible({ timeout: 30_000 });
  if (isPhoneViewport(page)) await candidate.click();
  await page.locator('[data-tour="optimize-apply"]').click();
  await confirmCandidatePayoutWarning(page);
  await closePhonePanelSheet(page);

  // From here on, no frame may call the run unconfirmed or another game's.
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    new MutationObserver((changes) => {
      for (const { target } of changes)
        if (target instanceof HTMLElement && target.dataset.stage)
          heard.push(target.getAttribute("aria-description") ?? "");
    }).observe(document.body, {
      subtree: true,
      attributeFilter: ["aria-description"],
    });
  });
  await openStage(page, "Generate");
  await says({ Game: gameDone, Targets: targetsDone, Optimize: applied });
  const start = button(page, "Start search");
  if (!(await start.isVisible())) await button(page, "Budget").first().click();
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs &&
      response.request().method() === "POST",
  );
  await start.click();
  const { id } = (await (await submitted).json()) as { id: string };
  await closePhonePanelSheet(page);
  const result = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${id}"] button`)
    .first();
  await expect(result).toBeVisible({ timeout: 60_000 });
  if ((await result.getAttribute("aria-pressed")) !== "true")
    await result.click();
  await expect(result).toHaveAttribute("aria-pressed", "true");
  await says({ Generate: "" });
  await openStage(page, "Game");
  await says({ Generate: matches, Analyze: "", Export: "" });
  await saveDraft(page);
  await says({ Optimize: applied, Generate: matches });

  await openStage(page, "Targets");
  await (
    await openTargetShape(page)
  )
    .getByRole("group", { name: "Volatility profiles" })
    .getByRole("button", { name: /^High/u })
    .click();
  await closePhonePanelSheet(page);
  await says({
    Game: gameDone,
    Optimize: "Optional: changed after a candidate was applied",
    Generate: "Not done: the game, targets or wager changed after this result",
  });
  await undoDraft(page);
  await says({ Optimize: applied, Generate: matches });
  const heard = await page.evaluate(
    () => (window as unknown as { heard: string[] }).heard,
  );
  expect(heard).toContain(matches);
  expect(heard.filter((text) => /confirm|another|linked/u.test(text))).toEqual(
    [],
  );

  // A reopened game remembers no Apply, but its result still passes each stage.
  // Save the undone draft first, or the reload can reopen the edited one.
  await saveDraft(page);
  await page.reload();
  await says({ Game: gameDone, Optimize: notApplied, Generate: matches });

  await page.goto("/studio/1");
  await button(page, "Start 5×3 Lines").click();
  await expectStageLoaded(page);
  await saveDraft(page);
  await page.reload();
  await expectStageLoaded(page);
  await says({ Game: "", Targets: "", Optimize: "Optional", Generate: "" });
  await says({ Analyze: locked, Export: locked });
});
