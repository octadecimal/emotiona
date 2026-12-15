import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import reference from "../../../docs/solar-ridge/reference/runs.json" with { type: "json" };

test("returns to the exact scrolled and paused personal workspace", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: /Create your game/ }).press("Enter");
  const name = page.getByRole("textbox");
  await name.fill("Personal Ridge");
  await name.press("Enter");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  const draw = page.getByRole("textbox", { name: "Go to draw" });
  await draw.fill("123456");
  await draw.press("Enter");
  const slider = page.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveValue("123456");
  const trigger = page.getByRole("button", {
    name: "Guided tour",
    exact: true,
  });
  await trigger.focus();
  const run = await page
    .getByRole("combobox", { name: "Run", exact: true })
    .inputValue();
  const scroll = await page.evaluate(() => {
    window.scrollTo(0, 400);
    return window.scrollY;
  });
  expect(scroll).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Midnight Valley", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Personal Ridge" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(slider).toHaveValue("123456");
  await expect(
    page.getByRole("combobox", { name: "Run", exact: true }),
  ).toHaveValue(run);
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
});

function card(page: Page) {
  return page.locator(".tour-card");
}

test("keeps the exercise out of the planned mix introduction", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");
  await card(page).locator(".button-primary").press("Enter");
  await expect(card(page).getByText("2 of 13")).toBeVisible();
  await expect(exerciseControls(page).exercise).toHaveCount(0);
});

test("reveals both observed outcomes by the eighth stop", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");
  const introduction = [
    [
      /Meet Midnight Valley/,
      /How often should a slot machine pay, and how much/,
    ],
    [
      /Plan the payouts/,
      /100,000 spin results with set counts for each payout/,
    ],
    [/Can we waste fewer spins/, /Each draw gives us one possible spin/],
    [/See what’s missing/, /odds, the chance of drawing each payout/],
    [
      /Find better odds/,
      /mixes promising sets of odds and makes a few random changes/,
    ],
    [/The best estimate/, /100,348 draws. We still need to test it/],
    [/The new odds fill the pool/, /101,960.*110,000-draw limit/],
    [
      /Draws to fill the pool fell from 208,421 to 101,960/,
      /5,442 empty spots to a full pool/,
    ],
  ] as const;
  for (const [offset, [title, explanation]] of introduction.entries()) {
    const dialog = card(page);
    await expect(dialog.getByText(`${offset + 1} of 13`)).toBeVisible();
    await expect(dialog).toHaveAccessibleName(title);
    await expect(dialog).toHaveAccessibleDescription(explanation);
    await expect(exerciseControls(page).exercise).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Skip tour" }),
    ).toBeInViewport({ ratio: 1 });
    const primary = dialog.locator(".button-primary");
    await expect(primary).toBeInViewport({ ratio: 1 });
    if (offset < introduction.length - 1) await primary.press("Enter");
  }
  await expect(card(page).getByRole("heading")).toHaveText(
    "Draws to fill the pool fell from 208,421 to 101,960",
  );
  await clearance(
    page,
    page.locator(".sample-workspace .compare-summary > :first-child"),
  );
  if (info.project.name === "desktop") {
    const rate = page.locator(
      ".sample-workspace .compare-summary .compare-candidates",
    );
    await clearance(page, rate);
    await page.setViewportSize({ width: 896, height: 700 });
    await clearance(page, rate);
    await clearance(
      page,
      page.locator(".sample-workspace .compare-summary > :first-child"),
    );
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );
});

function exerciseControls(page: Page) {
  const exercise = card(page).getByRole("group", {
    name: "Try the 100×+ odds",
  });
  return {
    exercise,
    tune: exercise.getByRole("button", { name: "Tune 100×+ draw odds" }),
    odds: exercise.getByRole("slider", { name: "100×+ draw odds" }),
    readout: exercise.locator(".tour-odds-readout"),
  };
}

test("restores the exercise on Back before the pending drag can reach planning", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const requests: (string | null)[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/plan")
      requests.push(request.postData());
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");
  await reachExercise(page);
  const { tune, odds, readout } = exerciseControls(page);
  await tune.press("Alt+ArrowDown");
  await expect(odds).toBeFocused();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  // Hold a drag without letting its coalescing timer or a pointer release run.
  await odds.evaluate((input) => {
    input.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, "31000");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(readout).toContainText("190,323");
  const back = card(page).getByRole("button", { name: "Back", exact: true });
  await back.evaluate((button: HTMLButtonElement) => button.click());
  await page.clock.runFor(150);
  await page.clock.resume();
  await expect(card(page).getByText("8 of 13")).toBeVisible();
  await advance(page, "Explore the details", 9);
  await expect(tune).toContainText("0.030%");
  await expect(readout).toContainText("196,667");
  expect(requests.length).toBeGreaterThan(0);
  expect(new Set(requests).size).toBe(2);
  expect(requests.every((body) => !body?.includes("0.99969"))).toBe(true);
  await tune.press("Enter");
  await expect(odds).toBeFocused();
  if (info.project.name === "narrow-phone") await back.tap();
  else await back.click();
  await expect(card(page).getByText("8 of 13")).toBeVisible();
});

test("closes the slider on the first Escape and survives an aborted plan completing after Skip", async ({
  page,
}, info) => {
  await page.setViewportSize(
    info.project.name === "narrow-phone"
      ? { width: 320, height: 640 }
      : { width: 1366, height: 768 },
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const fetchPlan = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (
        input !== "/api/v1/plan" ||
        typeof options?.body !== "string" ||
        !options.body.includes("0.99969")
      )
        return fetchPlan(input, options);

      const state = document.documentElement.dataset;
      // Let the actual plan finish even if the app aborts its own request.
      const release = new Promise<void>((resolve) => {
        window.addEventListener("release-exercise-response", () => resolve(), {
          once: true,
        });
      });
      options.signal?.addEventListener("abort", () => {
        state.exercisePlan = "aborted";
      });
      state.exercisePlan = "requested";
      const response = await fetchPlan(input, { ...options, signal: null });
      await release;
      state.exerciseCompletion = String(response.status);
      return response;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Create your game/i }).press("Enter");
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Personal Payouts");
  await name.press("Enter");
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("345678");
  const launch = page.getByRole("button", { name: "Guided tour", exact: true });
  await launch.press("Enter");
  await reachExercise(page);
  const plannedMixHeading = page.locator(
    ".sample-workspace [data-tour='planned-mix'] h2",
  );
  await clearance(page, plannedMixHeading);
  const { exercise, tune, odds, readout } = exerciseControls(page);
  await tune.press("Enter");
  await expect(odds).toBeFocused();
  for (const control of [
    tune,
    readout,
    exercise.getByRole("button", { name: "Undo slider changes" }),
    card(page).getByRole("button", { name: "Skip tour" }),
    card(page).getByRole("button", { name: "Back", exact: true }),
    card(page).getByRole("button", { name: "Rewind the first run" }),
  ])
    await expect(control).toBeInViewport({ ratio: 1 });
  await clearance(page, plannedMixHeading);
  if (info.project.name === "narrow-phone") {
    await expect
      .poll(() =>
        plannedMixHeading.evaluate((heading) => {
          const card = document.querySelector<HTMLElement>(".tour-card");
          if (!card) return null;
          const bounds = card.getBoundingClientRect();
          return {
            belowHeading:
              bounds.top - heading.getBoundingClientRect().bottom >= 18,
            withinEdges:
              bounds.left >= 16 &&
              bounds.right <= innerWidth - 16 &&
              bounds.top >= 16 &&
              bounds.bottom <= innerHeight - 16,
            noInternalOverflow:
              card.scrollHeight === card.clientHeight &&
              card.scrollWidth === card.clientWidth,
          };
        }),
      )
      .toEqual({
        belowHeading: true,
        withinEdges: true,
        noInternalOverflow: true,
      });
  }
  await page.keyboard.press("ArrowRight");
  await expect(readout).toContainText("190,323");
  await exercise
    .getByRole("button", { name: "Undo slider changes" })
    .press("Enter");
  await expect(odds).toBeFocused();
  await expect(readout).toContainText("196,667");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(odds).toHaveCount(0);
  await expect(tune).toBeFocused();
  await expect(tune).toContainText("0.031%");
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
  await expect(budget).toHaveValue("345678");

  await launch.press("Enter");
  await reachExercise(page);
  await expect(tune).toContainText("0.030%");
  await tune.press("Enter");
  await odds.press("ArrowRight");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-exercise-plan", "requested");
  const skip = card(page).getByRole("button", { name: "Skip tour" });
  await skip.click();
  await expect(launch).toBeFocused();
  await expect(root).toHaveAttribute("data-exercise-plan", "aborted");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("release-exercise-response")),
  );
  await expect(root).toHaveAttribute("data-exercise-completion", "200");
  await expect(budget).toHaveValue("345678");
  await launch.press("Enter");
  await reachExercise(page);
  await expect(tune).toContainText("0.030%");
  await expect(readout).toContainText("196,667");
});

test("keeps keyboard focus on Back as a tooltip settles", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");

  async function focusOnStep(primaryName: string) {
    const primary = card(page).getByRole("button", {
      name: primaryName,
      exact: true,
    });
    await expect
      .poll(
        async () => {
          await page.clock.runFor(16);
          return primary.evaluateAll(
            (elements) => elements[0] === document.activeElement,
          );
        },
        { intervals: [20] },
      )
      .toBe(true);
  }

  await focusOnStep("See the plan");
  await page.keyboard.press("Enter");
  await focusOnStep("Build the pool");
  const back = card(page).getByRole("button", { name: "Back", exact: true });
  await page.keyboard.press("Shift+Tab");
  await expect(back).toBeFocused();
  await page.clock.runFor(150);
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await focusOnStep("See the plan");
});

test("traps keyboard focus in the paused tour and lets a reader retry", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const runs = "**/api/v1/runs";
  await page.route(runs, (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: { code: "service_busy", message: "The run service is busy." },
      },
    }),
  );
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await expect(card(page).getByText("1 of 13")).toBeVisible();
  await advance(page, "See the plan", 2);
  await card(page)
    .getByRole("button", { name: "Build the pool" })
    .press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  const skip = dialog.getByRole("button", { name: "Skip tour" });
  await expect(retry).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(retry).toBeFocused();
  await page.unroute(runs);
  await page.keyboard.press("Enter");
  await expect(card(page).getByText("3 of 13")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
});

test("retries the tight plan and can skip a failed search", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const runs: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/runs")
      runs.push(request.postData() ?? "");
  });
  const plan = "**/api/v1/plan";
  const search = "**/api/v1/search";
  const error = {
    status: 503,
    json: {
      error: { code: "service_busy", message: "The service is busy." },
    },
  };
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await advance(page, "See the plan", 2);
  await advance(page, "Build the pool", 3);
  await page.route(plan, (route) => route.fulfill(error));
  await card(page)
    .getByRole("button", { name: "Try 110,000 draws" })
    .press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  await expect(retry).toBeFocused();
  expect(runs).toHaveLength(1);
  await page.unroute(plan);
  await retry.press("Enter");
  await expect(card(page).getByText("4 of 13")).toBeVisible();
  expect(runs).toHaveLength(2);
  expect(JSON.parse(runs[1] ?? "null") as unknown).toMatchObject({
    budget: 110_000,
  });
  await page.route(search, (route) => route.fulfill(error));
  await card(page)
    .getByRole("button", { name: "Find better odds" })
    .press("Enter");
  await expect(retry).toBeFocused();
  await dialog.getByRole("button", { name: "Skip tour" }).press("Enter");
  await page.unroute(search);
  await expect(launch).toBeFocused();
  await launch.press("Enter");
  await expect(card(page).getByText("1 of 13")).toBeVisible();
});

test("exiting during the tight run aborts generation and starts fresh on relaunch", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await advance(page, "See the plan", 2);
  await advance(page, "Build the pool", 3);
  const tightRun = "**/api/v1/runs";
  // Leave the request stalled until leaving the sample aborts it.
  await page.route(tightRun, () => undefined);
  const pending = page.waitForRequest(tightRun);
  const aborted = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/runs"),
  );
  try {
    await card(page)
      .getByRole("button", { name: "Try 110,000 draws" })
      .press("Enter");
    expect((await pending).postDataJSON() as unknown).toMatchObject({
      budget: 110_000,
    });
    await page.keyboard.press("Escape");
    await expect(launch).toBeFocused();
    expect((await aborted).failure()?.errorText).toBe("net::ERR_ABORTED");
  } finally {
    await page.unroute(tightRun);
  }
  await launch.press("Enter");
  await advance(page, "See the plan", 2);
  await advance(page, "Build the pool", 3);
  await expect(
    page
      .locator(".sample-workspace")
      .getByRole("slider", { name: "Candidate draw" }),
  ).toHaveValue("208421");
});

async function advance(page: Page, label: string, step: number) {
  await card(page)
    .getByRole("button", { name: label, exact: true })
    .press("Enter");
  await expect(
    card(page).getByText(`${step} of 13`, { exact: true }),
  ).toBeVisible();
}

async function reachExercise(page: Page) {
  for (const [index, label] of [
    "See the plan",
    "Build the pool",
    "Try 110,000 draws",
    "Find better odds",
    "See what it found",
    "Test the new odds",
    "Compare the runs",
    "Explore the details",
  ].entries())
    await advance(page, label, index + 2);
}

async function clearance(page: Page, target: Locator) {
  await expect
    .poll(async () => {
      const tooltip = await card(page).boundingBox();
      const item = await target.boundingBox();
      const viewport = page.viewportSize();
      if (!tooltip || !item || !viewport) return { tooltip, item, viewport };
      const clearance = Math.max(
        tooltip.x - item.x - item.width,
        item.x - tooltip.x - tooltip.width,
        tooltip.y - item.y - item.height,
        item.y - tooltip.y - tooltip.height,
      );
      const fits =
        tooltip.x >= 15 &&
        tooltip.y >= 0 &&
        tooltip.x + tooltip.width <= viewport.width - 15 &&
        tooltip.y + tooltip.height <= viewport.height &&
        tooltip.width <= 364 &&
        item.y >= 0 &&
        item.y + item.height <= viewport.height &&
        clearance >= 18;
      return fits ? true : { clearance, tooltip, item, viewport };
    })
    .toBe(true);
}

async function recordPans(page: Page) {
  await page.evaluate(() => {
    const root = document.documentElement;
    root.dataset.panTimes = "";
    new MutationObserver(() => {
      const duration = root.style.getPropertyValue("--tour-pan-time");
      if (duration) root.dataset.panTimes += `${duration} `;
    }).observe(root, { attributes: true, attributeFilter: ["style"] });
  });
}

test("takes the real 13-stop journey and leaves the sample open for deliberate export and replay", async ({
  page,
}, info) => {
  const phone = info.project.name === "narrow-phone";
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1440, height: 970 },
  );
  test.setTimeout(70_000);
  await page.goto("/");
  if (phone) {
    await page
      .getByRole("button", { name: /Create your game/i })
      .press("Enter");
    const name = page.getByRole("textbox", { name: "Game name" });
    await name.fill("Midnight Valley");
    await name.press("Enter");
    for (const budget of ["80000", "90000"]) {
      await page
        .getByRole("spinbutton", { name: "Candidate budget" })
        .fill(budget);
      const generate = page.getByRole("button", {
        name: "Generate",
        exact: true,
      });
      await expect(generate).toBeEnabled();
      await generate.press("Enter");
      await expect(
        page.getByRole("heading", { name: "Selection playback" }),
      ).toBeVisible();
      if (budget === "80000")
        await page.getByRole("button", { name: "Edit targets" }).press("Enter");
    }
  }
  const requests = { runs: 0, search: 0, export: 0 };
  const runSpecs: (string | null)[] = [];
  let downloads = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/runs") {
      requests.runs++;
      runSpecs.push(request.postData());
    }
    if (path === "/api/v1/search") requests.search++;
    if (path === "/api/v1/export") requests.export++;
  });
  page.on("download", () => downloads++);
  const launch = page.getByRole("button", {
    name: phone ? "Guided tour" : "Take the guided tour",
    exact: true,
  });
  const originalPlan = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/v1/plan",
  );
  await launch.press("Enter");
  await expect(card(page).getByText("1 of 13")).toBeVisible();
  await expect(
    card(page).getByRole("button", { name: "See the plan" }),
  ).toBeFocused();
  await clearance(page, page.locator(".sample-workspace .workspace-frame"));
  await expect(page.locator(".guided-sample > header")).toHaveCSS(
    "position",
    "static",
  );
  await expect(page.getByRole("navigation", { name: "Run views" })).toHaveCount(
    0,
  );
  await advance(page, "See the plan", 2);
  const sample = page.locator(".sample-workspace");
  await expect(sample.getByText("196,667", { exact: true })).toBeVisible();
  await expect(
    sample.getByRole("row", { name: /100×\+ 150× 59/ }),
  ).toBeVisible();
  await expect(card(page)).toContainText("100,000 spin results");
  await expect(card(page)).toContainText(
    "7× payout can’t replace a missing 3×",
  );
  await expect(exerciseControls(page).exercise).toHaveCount(0);
  await advance(page, "Build the pool", 3);
  expect(runSpecs[0]).toBe((await originalPlan).postData());
  const slider = sample.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveValue("208421");
  await expect(sample.getByRole("status")).toContainText(
    "Pool filled at draw 208,421",
  );
  await advance(page, "Back", 2);
  await expect(exerciseControls(page).exercise).toHaveCount(0);
  await advance(page, "Build the pool", 3);
  expect(requests.runs).toBe(1);

  await advance(page, "Try 110,000 draws", 4);
  const shortage = sample.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  await expect(shortage.getByRole("listitem")).toHaveCount(7);
  await expect(
    shortage.getByRole("listitem").filter({ hasText: "2–5×" }),
  ).toHaveText("2–5×: 46");
  await expect(card(page)).toContainText("4,154 of the 4,200");
  await expect(card(page)).toContainText("the chance of drawing each payout");
  await expect(
    sample.getByText("94,558", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    sample.getByText("85.82%", { exact: true }).first(),
  ).toBeVisible();
  await advance(page, "Back", 3);
  await expect(slider).toHaveValue("208421");
  await advance(page, "Try 110,000 draws", 4);
  await expect(shortage).toBeVisible();
  expect(requests.runs).toBe(2);

  await advance(page, "Find better odds", 5);
  await expect(
    sample.getByRole("heading", { name: "Supply fitness" }),
  ).toBeVisible();
  await expect(card(page)).toContainText("Without drawing any spins");
  await expect(card(page)).toContainText("genetic algorithm");
  await clearance(page, sample.locator(".optimize-chart"));
  await advance(page, "See what it found", 6);
  await expect(
    sample.getByRole("slider", { name: "Select generation" }),
  ).toHaveValue("32");
  await expect(sample.getByText("100,348", { exact: true })).toBeVisible();
  await advance(page, "Test the new odds", 7);
  await expect(sample.getByRole("status")).toContainText(
    "Pool filled at draw 101,960",
  );
  await advance(page, "Back", 6);
  await advance(page, "Test the new odds", 7);
  await advance(page, "Compare the runs", 8);
  const comparison = sample.getByRole("group", { name: "Key results" });
  const activeFill = comparison.locator(":scope > :first-child");
  const candidateChange = comparison.locator(".compare-candidates");
  await expect(activeFill).toContainText("Draw 101,960");
  await expect(comparison).toContainText("Never filled");
  await expect(comparison).toContainText("5,442 seeds short");
  await expect(candidateChange).toContainText("+34.71 pp");
  await expect(candidateChange).toContainText("74.01% → 108.72%");
  await expect(
    sample
      .getByRole("combobox", { name: "Baseline run" })
      .locator("option:checked"),
  ).toContainText("Run 2 · 110,000 draws");
  await expect(sample.getByRole("table", { name: "Candidates" })).toContainText(
    "108.72%",
  );
  await expect(sample.getByRole("table", { name: "Retained" })).toContainText(
    "96.00%",
  );
  await expect(card(page)).toContainText("110,000 draws");
  await expect(card(page)).toContainText("5,442 empty spots to a full pool");
  await expect(card(page)).toContainText("74.01% to 108.72%");
  await expect(card(page)).toContainText("all draws, even discarded spins");
  await expect(card(page)).toContainText("The planned payouts stayed the same");
  await clearance(page, activeFill);
  if (!phone) await clearance(page, candidateChange);

  await advance(page, "Explore the details", 9);
  await expect(card(page)).toContainText("Return to player (RTP)");
  await clearance(page, sample.locator("[data-tour='planned-mix'] h2"));
  const { exercise, tune, odds, readout } = exerciseControls(page);
  await expect(exercise.getByText("Auto-balance on")).toBeVisible();
  await expect(exercise.getByText("72.92%")).toBeVisible();
  await expect(exercise.getByText("96.00%")).toBeVisible();
  await expect(tune).toHaveAttribute("data-tour", "tune-100-plus-odds");
  await expect(tune).toContainText("0.030%");
  if (phone) await tune.tap();
  else await tune.press("Enter");
  await expect(odds).toBeFocused();
  if (phone)
    await exercise
      .getByRole("button", { name: "Increase 100×+ draw odds" })
      .tap();
  else await page.keyboard.press("ArrowRight");
  await expect(odds).toHaveAttribute("aria-valuetext", "0.031%");
  await expect(readout).toContainText("190,323");
  await expect(readout).toContainText("73.07%");
  await expect(readout).toContainText("96.00%");
  await advance(page, "Back", 8);
  await expect(candidateChange).toContainText("74.01% → 108.72%");
  await advance(page, "Explore the details", 9);
  await expect(tune).toContainText("0.030%");
  await expect(readout).toContainText("196,667");
  await expect(odds).toHaveCount(0);
  const rewind = card(page).getByRole("button", {
    name: "Rewind the first run",
  });
  if (phone) await rewind.tap();
  else await rewind.click();
  await expect(card(page).getByText("10 of 13")).toBeVisible();
  expect(requests.runs).toBe(3);
  await clearance(page, sample.locator(".playback-chart"));
  await expect(slider).toHaveValue("149259");
  await expect(sample.getByRole("status")).toContainText(/lifted retained RTP/);
  await expect(card(page)).toContainText("counts all draws");

  await advance(page, "View distribution", 11);
  await expect(sample.locator(".playback")).toHaveCount(0);
  await expect(
    sample.getByText("Candidate 73.02%", { exact: true }),
  ).toBeVisible();
  await expect(
    sample.getByText("96.00%", { exact: true }).first(),
  ).toBeVisible();
  await clearance(page, sample.locator(".overview-distribution"));
  await advance(page, "Inspect the 100×+ bucket", 12);
  const bucket = sample.getByRole("group", { name: "Selected bucket" });
  await expect(bucket).toContainText("140 (0.028%)");
  await expect(bucket).toContainText("59 (0.059%)");
  await expect(
    sample.getByRole("row", { name: /50,430 2,140 Retained/ }),
  ).toBeVisible();
  await expect(card(page)).toContainText("a number that recreates a result");
  await advance(page, "Replay draw", 12);
  await expect(
    card(page).getByRole("heading", { name: "Replay draw 2,140" }),
  ).toBeVisible();
  await expect(slider).toHaveValue("2140");
  await expect(sample.locator('[data-tour="replayed-seed"]')).toBeInViewport();
  await advance(page, "Back", 12);
  await expect(
    sample.getByRole("row", { name: /50,430 2,140 Retained/ }),
  ).toBeInViewport();
  await advance(page, "Back", 11);
  await advance(page, "Inspect the 100×+ bucket", 12);
  await advance(page, "Replay draw", 12);
  await advance(page, "Check the new pool", 13);
  await expect(
    sample.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  await page.setViewportSize(
    phone ? { width: 375, height: 812 } : { width: 1280, height: 900 },
  );
  await clearance(page, sample.locator(".checks-header"));
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1440, height: 970 },
  );
  await card(page).getByRole("button", { name: "Finish" }).press("Enter");
  await expect(card(page)).toHaveCount(0);
  const returnButton = page.getByRole("button", { name: "Return to studio" });
  await expect(returnButton).toBeFocused();
  await expect(
    page.getByText(/Export anything.*return.*reload or close/i),
  ).toBeVisible();
  const sampleHeader = page.locator(".guided-sample > header");
  const picker = sampleHeader.getByRole("combobox", {
    name: "Run",
    exact: true,
  });
  const nav = sampleHeader.getByRole("navigation", { name: "Run views" });
  await expect(sampleHeader).toHaveCSS("position", "sticky");
  await expect(picker).toBeInViewport({ ratio: 1 });
  const checksView = nav.getByRole("button", { name: "Checks", exact: true });
  await expect(checksView).toHaveAttribute("aria-current", "page");
  await expect(checksView).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(
    phone ? { width: 320, height: 640 } : { width: 1100, height: 768 },
  );
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(checksView).toBeInViewport({ ratio: 1 });
  await expect(returnButton).toBeFocused();
  await expect(sample.locator(".checks-header")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("navigation", { name: "Run views" })).toHaveCount(
    1,
  );
  await expect
    .poll(async () => {
      const [header, checks] = await Promise.all([
        sampleHeader.boundingBox(),
        sample.locator(".checks-header").boundingBox(),
      ]);
      return Boolean(
        header && checks && checks.y >= header.y + header.height + 7,
      );
    })
    .toBe(true);
  expect(requests).toEqual({ runs: 3, search: 1, export: 0 });
  expect(runSpecs.map((body) => JSON.parse(body ?? "null") as unknown)).toEqual(
    reference.runs.map(({ name, budget, thresholds }) => ({
      seed: reference.seed,
      budget,
      poolSize: reference.poolSize,
      rtpPercent: reference.rtpPercent,
      hitPercent: reference.hitPercent,
      volatility: "medium",
      quotas:
        name === "variant-g32"
          ? { mode: "fixed", counts: reference.quotas }
          : { mode: "fitted" },
      thresholds,
    })),
  );
  expect(downloads).toBe(0);

  const download = page.waitForEvent("download");
  await sample.getByRole("button", { name: "Export pool JSON" }).press("Enter");
  const path = await (await download).path();
  const bundle: unknown = JSON.parse(await readFile(path, "utf8"));
  expect(bundle).toMatchObject({
    title: "Midnight Valley",
    gameId: expect.stringMatching(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    ),
    kind: "pool",
    spec: {
      seed: 48_291,
      budget: 110_000,
      poolSize: 100_000,
    },
  });
  expect(bundle).toHaveProperty("shuffledSeeds.0", 137545);
  await sample.getByRole("button", { name: "Open replay" }).press("Enter");
  await page
    .getByRole("dialog")
    .getByLabel("Emotiona JSON file")
    .setInputFiles(path, { timeout: 5000 });
  await expect(picker.getByRole("option")).toHaveCount(4);
  await picker.selectOption({ label: "Run 1 · 500,000 draws" });
  await nav.getByRole("button", { name: "Overview" }).press("Enter");
  await expect(
    sample.getByRole("heading", { name: "Payout distribution" }),
  ).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/tour-panning/);
  const distribution = sample.getByRole("region", {
    name: "Payout distribution",
  });
  await distribution
    .getByRole("button", { name: /^100×\+ distribution/ })
    .press("Enter");
  await expect(bucket).toContainText("100×+ bucket");
  await nav.getByRole("button", { name: "Overview" }).press("Enter");
  await distribution
    .locator("summary")
    .filter({ hasText: "Bucket data" })
    .press("Enter");
  await distribution
    .getByRole("button", { name: "Select 100×+ bucket" })
    .press("Enter");
  await expect(bucket).toContainText("100×+ bucket");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );
  await returnButton.press("Enter");
  await expect(launch).toBeFocused();
  await expect(sample).toHaveCount(0);
  if (phone) {
    await expect(
      page
        .getByRole("combobox", { name: "Run", exact: true })
        .getByRole("option"),
    ).toHaveText(["Run 1 · 80,000 draws", "Run 2 · 90,000 draws"]);
    await page
      .getByRole("button", { name: "Compare", exact: true })
      .press("Enter");
    await expect(
      page.getByRole("combobox", { name: "Baseline run" }).getByRole("option"),
    ).toHaveText(["Choose a baseline", "Run 1 · 80,000 draws"]);
    await page
      .getByRole("button", { name: "Checks", exact: true })
      .press("Enter");
    await page.getByRole("button", { name: "Open replay" }).press("Enter");
    await page.getByLabel("Emotiona JSON file").setInputFiles(path);
    const foreign = page.getByRole("dialog", {
      name: "Midnight Valley replay",
    });
    await expect(
      foreign.getByRole("heading", { name: "Targets met" }),
    ).toBeVisible();
    await foreign.getByRole("button", { name: "Return" }).press("Enter");
    await expect(
      page
        .getByRole("combobox", { name: "Run", exact: true })
        .getByRole("option"),
    ).toHaveCount(2);
  }
});

test("uses tour pan timings and suspends a personal search until return", async ({
  page,
}, info) => {
  const phone = info.project.name === "narrow-phone";
  await page.setViewportSize(
    phone ? { width: 375, height: 812 } : { width: 1440, height: 970 },
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  await page
    .getByRole("spinbutton", { name: "Candidate budget" })
    .fill("110000");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await page.getByRole("button", { name: "Start experiment" }).press("Enter");
  await expect(
    page.getByRole("slider", { name: "Select generation" }),
  ).toBeVisible();
  const launch = page.getByRole("button", { name: "Guided tour", exact: true });
  await launch.press("Enter");
  await expect(card(page).getByText("1 of 13")).toBeVisible();
  const personalGeneration = page.locator(
    ".workspace:not(.sample-workspace) .optimize-scrubber input",
  );
  const cursor = await personalGeneration.inputValue();
  expect(Number(cursor)).toBeLessThan(32);
  await reachExercise(page);
  await recordPans(page);
  await advance(page, "Rewind the first run", 10);
  await advance(page, "View distribution", 11);
  await expect(page.locator(".sample-workspace .playback")).toHaveCount(0);
  await advance(page, "Inspect the 100×+ bucket", 12);
  await expect(page.locator("html")).toHaveAttribute(
    "data-pan-times",
    phone ? "420ms 490ms " : "510ms 620ms ",
  );
  await expect(personalGeneration).toHaveValue(cursor);
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
  await expect(personalGeneration).not.toHaveValue(cursor);
});

test("skips by keyboard on a reduced-motion phone and preserves a personal draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: /Create your game/i }).press("Enter");
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Midnight Valley");
  await name.press("Enter");
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("345678");
  const launch = page.getByRole("button", { name: "Guided tour", exact: true });
  await launch.press("Enter");
  await expect(
    card(page).getByRole("button", { name: "See the plan" }),
  ).toBeFocused();
  await clearance(page, page.locator(".sample-workspace .workspace-frame"));
  await page.keyboard.press("Tab");
  await expect(
    card(page).getByRole("button", { name: "Skip tour" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(launch).toBeFocused();
  await expect(budget).toHaveValue("345678");
  await expect(
    page
      .getByRole("navigation", { name: "Run views" })
      .locator('[aria-current="page"]'),
  ).toHaveText("Targets");
});
