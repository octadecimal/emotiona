import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import reference from "../../../docs/solar-ridge/reference/runs.json" with { type: "json" };
import {
  backTo,
  card,
  launchWorkspaceTour,
  next,
  primary,
  reach,
  show,
  skipExercise,
  stepButton,
} from "./tour-steps";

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
  await page
    .getByRole("menuitem", { name: "Take the full tour" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Design how a slot pays", exact: true }),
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

test("introduces what Studio makes before the example and odds exercise", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");
  await expect(card(page)).toHaveAccessibleName("Design how a slot pays");
  await expect(card(page)).toHaveAccessibleDescription(/how often.*how much/i);
  await expect(exerciseControls(page).exercise).toHaveCount(0);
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
  await show(page, "goal");
  await next(page, "plan");
  await expect(tune).toContainText("0.030%");
  await expect(readout).toContainText("196,667");
  expect(requests.length).toBeGreaterThan(0);
  expect(new Set(requests).size).toBe(1);
  expect(requests.every((body) => !body?.includes("0.99969"))).toBe(true);
  await tune.press("Enter");
  await expect(odds).toBeFocused();
  if (info.project.name === "narrow-phone") await back.tap();
  else await back.click();
  await show(page, "goal");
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
  await launchWorkspaceTour(page);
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
    stepButton(page, "Skip this exercise"),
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

  await launchWorkspaceTour(page);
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
  await launchWorkspaceTour(page);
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

  await focusOnStep("What are we making?");
  await page.keyboard.press("Enter");
  await focusOnStep("See the workflow");
  const back = card(page).getByRole("button", { name: "Back", exact: true });
  await page.keyboard.press("Shift+Tab");
  await expect(back).toBeFocused();
  await page.clock.runFor(150);
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await focusOnStep("What are we making?");
});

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

async function reachExercise(page: Page) {
  await reach(page, "plan");
}

test("teaches the concepts before opening the example workspace", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Take the guided tour" })
    .press("Enter");
  const concepts = [
    ["welcome", "Design how a slot pays", "3 pay"],
    ["pool", "Make a pool of results", "3 credits paid"],
    ["workflow", "Plan, draw, and check", "Check"],
    ["seeds", "A seed lets you replay a spin", "Seed 42 pays 3× again"],
    ["buckets", "Give results a place to go", "Full"],
    ["odds", "Odds change how long it takes", "1 in 100 draws"],
    ["genetic-search", "Find a promising mix of odds", "Repeat"],
  ] as const;
  for (const [id, title, example] of concepts) {
    await show(page, id);
    await expect(card(page)).toHaveAccessibleName(title);
    await expect(page.locator(".tour-concept")).toContainText(example);
    await expect(
      page.getByRole("heading", { name: "Midnight Valley", exact: true }),
    ).toHaveCount(0);
    await expect(exerciseControls(page).exercise).toHaveCount(0);
    await expect(primary(page)).toBeInViewport({ ratio: 1 });
    await primary(page).press("Enter");
  }
  await show(page, "goal");
  await expect(
    page.getByRole("heading", { name: "Midnight Valley", exact: true }),
  ).toBeVisible();
  await expect(card(page)).toContainText("Midnight Valley");
});

test("retries first generation, search, optimized generation, and comparison", async ({
  page,
}) => {
  test.setTimeout(65_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await reachExercise(page);
  await skipExercise(page, "generate");
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  const skip = dialog.getByRole("button", { name: "Skip tour" });
  const errors = [
    ["runs", "Generate", "generate"],
    ["search", "Start experiment", "search"],
    ["runs", "Generate variant", "compare"],
  ] as const;
  const serviceError = {
    status: 503,
    json: {
      error: {
        code: "service_busy",
        message: "The service is busy.",
        path: null,
      },
    },
  };

  for (const [endpoint, action, id] of errors) {
    const route = `**/api/v1/${endpoint}`;
    await page.route(route, (request) => request.fulfill(serviceError));
    await stepButton(page, action).press("Enter");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(retry).toBeFocused();
    await page.unroute(route);
    await retry.press("Enter");
    await show(page, id);
    await expect(stepButton(page, action)).toBeFocused();
    if (id === "generate") {
      await stepButton(page, action).press("Enter");
      await show(page, "first-fill");
      await reach(page, "search");
    }
    if (id === "search") {
      await stepButton(page, action).press("Enter");
      await show(page, "search", 1);
      await next(page, "compare");
    }
  }
  const compareRoute = "**/api/v1/compare";
  await page.route(compareRoute, (route) => route.fulfill(serviceError));
  await stepButton(page, "Generate variant").press("Enter");
  await expect(retry).toBeFocused();
  await page.unroute(compareRoute);
  await retry.press("Enter");
  await show(page, "compare", 1);
  await expect(page.getByRole("group", { name: "Key results" })).toContainText(
    "101,960",
  );
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
});

test("aborts pending generation when leaving and can launch fresh", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await reachExercise(page);
  await skipExercise(page, "generate");
  const tightRun = "**/api/v1/runs";
  let generationRequests = 0;
  await page.route(tightRun, () => {
    generationRequests++;
  });
  const pending = page.waitForRequest(tightRun);
  const aborted = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/runs"),
  );
  try {
    await stepButton(page, "Generate").evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    expect((await pending).postDataJSON() as unknown).toMatchObject({
      budget: 110_000,
    });
    await expect(stepButton(page, "Generating…")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(launch).toBeFocused();
    expect((await aborted).failure()?.errorText).toBe("net::ERR_ABORTED");
    expect(generationRequests).toBe(1);
  } finally {
    await page.unroute(tightRun);
  }
  await launch.press("Enter");
  await reachExercise(page);
  await skipExercise(page, "generate");
  await stepButton(page, "Generate").press("Enter");
  await show(page, "first-fill");
  await expect(
    card(page).getByRole("slider", { name: "Candidate draw" }),
  ).toHaveAttribute("max", "110000");
});

test("retries the original plan and can skip a failed search", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const error = {
    status: 503,
    json: {
      error: {
        code: "service_busy",
        message: "The service is busy.",
        path: null,
      },
    },
  };
  const planRoute = "**/api/v1/plan";
  const searchRoute = "**/api/v1/search";
  await page.route(planRoute, (route) => route.fulfill(error));
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  await reach(page, "goal");
  await primary(page).press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  await expect(retry).toBeFocused();
  const skipFailedExercise = dialog.getByRole("button", {
    name: "Skip this exercise",
  });
  await expect(skipFailedExercise).toHaveCount(0);
  await page.unroute(planRoute);
  await retry.press("Enter");
  await show(page, "plan");
  await reach(page, "search");
  await page.route(searchRoute, (route) => route.fulfill(error));
  await stepButton(page, "Start experiment").press("Enter");
  await expect(retry).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription("The service is busy.");
  await expect(skipFailedExercise).toBeVisible();
  await page.unroute(searchRoute);
  await skipFailedExercise.press("Enter");
  await show(page, "search", 1);
  await expect(
    page.locator(".sample-workspace .optimize-scrubber input"),
  ).toHaveValue("32");
  const example =
    "Example. Generation 32 estimates the pool will fill in 100,348 draws.";
  await expect(card(page)).toContainText(example);
  await backTo(page, "search");
  await expect(card(page)).toContainText(example);
  await expect(stepButton(page, "Next")).toBeFocused();
  await expect(stepButton(page, "Try again")).toBeVisible();
  await stepButton(page, "Skip tour").press("Enter");
  await expect(launch).toBeFocused();
  await launch.press("Enter");
  await show(page, "welcome");
});

test("walks the full Midnight Valley tour and keeps file actions explicit", async ({
  page,
}, info) => {
  test.setTimeout(95_000);
  const phone = info.project.name === "narrow-phone";
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (!phone) await page.setViewportSize({ width: 1440, height: 970 });
  const requests = { runs: 0, search: 0, export: 0, replay: 0 };
  const runSpecs: unknown[] = [];
  const swapRequests: unknown[] = [];
  const accountWrites: string[] = [];
  const reelRequests: string[] = [];
  let downloads = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/runs") {
      requests.runs++;
      runSpecs.push(request.postDataJSON());
    }
    if (path === "/api/v1/search") requests.search++;
    if (path === "/api/v1/export") requests.export++;
    if (path === "/api/v1/replay") requests.replay++;
    if (path === "/api/v1/swaps") swapRequests.push(request.postDataJSON());
    if (path.startsWith("/api/v3/")) reelRequests.push(path);
    if (path.startsWith("/api/games") && request.method() !== "GET")
      accountWrites.push(`${request.method()} ${path}`);
  });
  page.on("download", () => downloads++);
  await page.goto("/");
  const launch = page.getByRole("button", { name: "Take the guided tour" });
  await launch.press("Enter");
  const welcomeUrl = page.url();
  async function activate(action: Locator) {
    if (phone) await action.tap();
    else await action.press("Enter");
  }
  async function walk(id: string, target = 0, direction = "next") {
    const action =
      direction === "back"
        ? card(page).getByRole("button", { name: "Back", exact: true })
        : primary(page);
    await activate(action);
    await show(page, id, target);
    await expect(primary(page)).toBeFocused();
    await expect(primary(page)).toBeInViewport({ ratio: 1 });
  }
  await show(page, "welcome");
  await walk("pool");
  await walk("workflow");
  await walk("seeds");
  await walk("workflow", 0, "back");
  await walk("seeds");
  await walk("buckets");
  await walk("odds");
  await walk("genetic-search");
  await walk("goal");
  await walk("genetic-search", 0, "back");
  await walk("goal");
  const sample = page.locator(".sample-workspace");
  await expect(
    sample.getByRole("spinbutton", { name: "Candidate budget" }),
  ).toHaveValue("110000");
  await expect(
    sample.getByRole("spinbutton", { name: "Starting seed" }),
  ).toHaveValue("48291");
  await activate(primary(page));
  await show(page, "plan");
  await expect(sample.getByText("196,667", { exact: true })).toBeVisible();
  await expect(
    sample.getByRole("row", { name: /100×\+ 150× 59/ }),
  ).toBeVisible();
  const { tune, odds } = exerciseControls(page);
  await expect(tune).toBeFocused();
  await activate(tune);
  await expect(odds).toBeFocused();
  await odds.press("ArrowRight");
  await show(page, "generate");
  await expect(card(page)).toContainText(/190,323.*73\.07%.*96\.00%/);
  await expect(stepButton(page, "Generate")).toBeFocused();
  await activate(stepButton(page, "Generate"));
  await show(page, "first-fill");
  const slider = sample.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveAttribute("max", "110000");
  await expect(slider).toHaveValue("0");
  const playbackControls = card(page).getByRole("group", {
    name: "Playback controls",
  });
  const resume = playbackControls.getByRole("button", { name: "Resume" });
  const pause = playbackControls.getByRole("button", { name: "Pause" });
  const scrub = playbackControls.getByRole("slider", {
    name: "Candidate draw",
  });
  await expect(resume).toBeInViewport({ ratio: 1 });
  await expect(scrub).toBeInViewport({ ratio: 1 });
  await activate(resume);
  await scrub.focus();
  await expect(resume).toBeVisible();
  await show(page, "first-fill");
  await activate(resume);
  await activate(pause);
  await show(page, "first-fill", 1);
  const jump = stepButton(page, "Jump to 0× fill");
  await scrub.press("End");
  await expect(slider).toHaveValue("110000");
  await activate(jump);
  await show(page, "first-fill", 2);
  await expect(slider).toHaveValue("90095");
  await expect(
    sample.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  const retained = sample
    .locator(".playback-metrics > div")
    .filter({ hasText: "Retained" })
    .getByRole("definition");
  await expect(retained).toHaveText("90,095");
  const advance = stepButton(page, "+1 draw");
  await scrub.press("End");
  await expect(advance).toBeDisabled();
  await scrub.press("ArrowRight");
  await show(page, "first-fill", 2);
  await activate(jump);
  await expect(slider).toHaveValue("90095");
  if (phone) await advance.tap();
  else await scrub.press("ArrowRight");
  await show(page, "first-fill", 3);
  await expect(slider).toHaveValue("90096");
  await expect(sample.locator(".playback-seed-current")).toContainText(
    "Discarded",
  );
  await expect(retained).toHaveText("90,095");
  await backTo(page, "first-fill", 2);
  await expect(card(page)).toContainText(/90,096.*discarded.*70,000.*90,095/);
  await expect(stepButton(page, "Try again")).toBeVisible();
  await activate(stepButton(page, "Try again"));
  await expect(slider).toHaveValue("90095");
  await activate(advance);
  await show(page, "first-fill", 3);
  await activate(primary(page));
  await show(page, "shortfall");
  const shortage = sample.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  await expect(shortage.getByRole("listitem")).toHaveCount(7);
  await expect(
    shortage.getByRole("listitem").filter({ hasText: "2–5×" }),
  ).toHaveText("2–5×: 46");
  await expect(
    sample.getByText("94,558", { exact: true }).first(),
  ).toBeVisible();
  const deficits = card(page).getByRole("combobox", {
    name: "Bucket deficits",
  });
  await deficits.selectOption({ index: 1 });
  await show(page, "shortfall");
  await expect(card(page)).toContainText("Choose 2–5×.");
  await deficits.selectOption({ label: "2–5× · 46 missing" });
  await show(page, "shortfall", 1);
  const bucket = sample.getByRole("group", { name: "Selected bucket" });
  for (const value of ["3×", "4,154", "4,200"])
    await expect(bucket).toContainText(value);

  await activate(primary(page));
  await show(page, "search");
  await activate(stepButton(page, "Start experiment"));
  await show(page, "search", 1);
  await expect(
    sample.getByRole("heading", { name: "Supply fitness" }),
  ).toBeVisible();
  await clearance(page, sample.locator(".optimize-metrics > :first-child"));
  await expect(
    sample.getByRole("slider", { name: "Select generation" }),
  ).toHaveValue("32");
  await expect(sample.getByText("100,348", { exact: true })).toBeVisible();
  await expect(
    card(page).getByText(
      "Generation 32 estimates the pool will fill in 100,348 draws.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(card(page)).toHaveAccessibleDescription(
    /prediction for the same planned counts.*run the selected odds/i,
  );
  await activate(primary(page));
  await show(page, "compare");
  await activate(stepButton(page, "Generate variant"));
  await show(page, "compare", 1);
  const comparison = sample.getByRole("group", { name: "Key results" });
  const activeFill = comparison.locator(":scope > :first-child");
  async function expectReferenceComparison() {
    await expect(activeFill).toContainText("Draw 101,960");
    await expect(comparison).toContainText("Never filled");
    await expect(comparison).toContainText("5,442 seeds short");
    await expect(comparison).toContainText("74.01% → 108.72%");
    await expect(
      sample
        .getByRole("combobox", { name: "Baseline run" })
        .locator("option:checked"),
    ).toContainText("Run 1 · 110,000 draws");
    await expect(sample.getByRole("table", { name: "Retained" })).toContainText(
      "96.00%",
    );
  }
  await expectReferenceComparison();
  const optimizedRunId = await sample.getAttribute("data-tour-run-id");
  const shortRunId = await sample.getAttribute("data-tour-source-run-id");
  expect(optimizedRunId).toBeTruthy();
  expect(shortRunId).toBeTruthy();
  expect(optimizedRunId).not.toBe(shortRunId);
  await backTo(page, "compare");
  await expect(card(page)).toContainText("101,960");
  await backTo(page, "search", 1);
  await expect(sample.getByText("100,348", { exact: true })).toBeVisible();
  await backTo(page, "search");
  await expect(stepButton(page, "Try again")).toBeVisible();
  await next(page, "search", 1);
  await next(page, "compare");
  await next(page, "compare", 1);
  await expect(sample).toHaveAttribute("data-tour-run-id", optimizedRunId!);
  await expect(sample).toHaveAttribute("data-tour-source-run-id", shortRunId!);
  expect(requests).toMatchObject({ runs: 2, search: 1 });
  await clearance(page, activeFill);
  await activate(primary(page));
  await show(page, "compare", 2);
  const runGuide = card(page).getByRole("combobox", {
    name: "Run",
    exact: true,
  });
  await runGuide.selectOption("short");
  await show(page, "compare", 3);
  await expect(slider).toHaveValue("110000");
  await expect(sample.getByRole("status")).toContainText("5,442");
  await expect(sample).toHaveAttribute("data-tour-run-id", shortRunId!);
  await runGuide.selectOption("optimized");
  await expect(slider).toHaveValue("101960");
  await expect(sample).toHaveAttribute("data-tour-run-id", optimizedRunId!);

  expect(requests.runs).toBe(2);
  await activate(primary(page));
  await show(page, "bucket");
  const referenceChoice = card(page).getByRole("combobox", {
    name: "Run",
    exact: true,
  });
  await expect(referenceChoice).toBeFocused();
  expect(requests.runs).toBe(2);
  await referenceChoice.selectOption("reference");
  await show(page, "bucket", 1);
  const referenceRunId = await sample.getAttribute("data-tour-run-id");
  await expect(sample).toHaveAttribute("data-tour-run", "reference");
  expect(referenceRunId).not.toBe(shortRunId);
  expect(referenceRunId).not.toBe(optimizedRunId);
  expect(requests.runs).toBe(3);
  await expect(bucket).toContainText("140 (0.028%)");
  await expect(bucket).toContainText("59 (0.059%)");

  const candidates = sample.getByRole("table", {
    name: /candidates in draw order/i,
  });
  const discarded = card(page).getByRole("button", { name: "Discarded" });
  await expect(discarded).toBeFocused();
  await activate(discarded);
  await show(page, "bucket", 2);
  await expect(
    candidates.getByRole("cell", { name: "Retained", exact: true }),
  ).toHaveCount(0);
  const retainedFilter = card(page).getByRole("button", { name: "Retained" });
  await activate(retainedFilter);
  await show(page, "bucket", 3);
  await expect(
    candidates.getByRole("cell", { name: "Discarded", exact: true }),
  ).toHaveCount(0);
  await walk("bucket", 2, "back");
  await expect(
    sample
      .getByRole("group", { name: "Filter candidates" })
      .getByRole("button", { name: "Retained", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await activate(primary(page));
  await show(page, "bucket", 3);
  const lookup = card(page).getByRole("textbox", { name: "Find seed" });
  const find = card(page).getByRole("button", { name: "Find", exact: true });
  await expect(lookup).toBeFocused();
  await lookup.fill("invalid");
  await activate(find);
  await expect(card(page).getByRole("alert")).toContainText(
    "Enter seed 50,430.",
  );
  await lookup.fill("50430");
  await activate(find);
  await show(page, "bucket", 4);
  await expect(
    candidates.getByRole("row", { name: /50,430 2,140 Retained/ }),
  ).toBeInViewport();
  const replayRare = card(page).getByRole("button", {
    name: "Replay draw for seed 50,430",
  });
  await expect(replayRare).toBeFocused();
  await activate(replayRare);
  await show(page, "bucket", 5);
  await expect(slider).toHaveValue("2140");
  await expect(sample).toHaveAttribute("data-tour-run-id", referenceRunId!);
  await expect(sample.locator(".playback-seed-current")).toContainText(
    "Seed #50,430 · 150×",
  );
  await expect(sample.locator(".playback-seed-current")).toContainText("Kept");

  await activate(primary(page));
  await show(page, "practice-swap");
  const swap = card(page).getByRole("button", {
    name: "Swap seeds",
    exact: true,
  });
  const undo = card(page).getByRole("button", { name: "Undo last swap" });
  const history = sample.getByRole("list", { name: "Applied swaps" });
  const emptyHistory = sample.getByText("Swap history (0)", { exact: true });
  await expect(swap).toBeFocused();
  await expect(undo).toHaveCount(0);
  const swapRoute = "**/api/v1/swaps";
  await page.route(swapRoute, (route) => route.abort("failed"), { times: 1 });
  await activate(swap);
  await expect(card(page).getByRole("alert")).toBeVisible();
  await expect(history).toHaveCount(0);
  await expect(swap).toBeEnabled();

  await activate(swap);
  await expect(history).toHaveText("50,430 → 256,902");
  await walk("bucket", 5, "back");
  await activate(primary(page));
  await show(page, "practice-swap");
  await expect(emptyHistory).toBeVisible();

  await activate(swap);
  await expect(history).toHaveText("50,430 → 256,902");
  await expect(bucket).toContainText("59 (0.059%)");
  await expect(undo).toBeFocused();
  await activate(undo);
  await show(page, "swap");
  await expect(emptyHistory).toBeVisible();
  await expect(history).toHaveCount(0);
  await walk("practice-swap", 0, "back");
  await expect(emptyHistory).toBeVisible();
  await expect(swap).toHaveCount(0);
  await activate(card(page).getByRole("button", { name: "Try again" }));
  await expect(swap).toBeEnabled();

  await page.route(swapRoute, () => undefined);
  const pendingSwap = page.waitForRequest(swapRoute);
  const abortedSwap = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/swaps"),
  );
  try {
    await activate(swap);
    await pendingSwap;
    await activate(
      card(page).getByRole("button", { name: "Skip this exercise" }),
    );
    await show(page, "swap");
    expect((await abortedSwap).failure()?.errorText).toBe("net::ERR_ABORTED");
  } finally {
    await page.unroute(swapRoute);
  }
  await expect(emptyHistory).toBeVisible();
  await expect(sample).toHaveAttribute("data-tour-run-id", referenceRunId!);
  expect(requests.runs).toBe(3);
  await walk("symbols-configure");
  await expect(card(page)).toHaveAccessibleName(
    "Give Midnight Valley a symbol grid",
  );
  await expect(sample).toBeHidden();
  await walk("swap", 0, "back");
  await expect(history).toHaveCount(0);
  await walk("symbols-configure");
  const symbols = page.locator(".symbols-tour-scene");
  const symbolView = (target: string) =>
    symbols.locator(`[data-symbol-tour-target='${target}']`);
  await expect(symbolView("configure")).toBeVisible();
  await clearance(page, symbolView("configure").locator("table"));
  await walk("symbols-rules");
  await expect(symbolView("lines")).toBeVisible();
  await walk("symbols-rules", 1);
  await expect(symbolView("any-pays")).toBeVisible();
  await walk("symbols-forecast");
  await expect(symbolView("forecast")).toBeVisible();
  const estimate = symbolView("forecast").locator(
    "div:has(> dt:text-is('Estimated draws'))",
  );
  await expect(estimate).toContainText("334");
  await clearance(page, estimate);
  await walk("symbols-forecast", 1);
  const seedView = symbolView("seed");
  await clearance(
    page,
    seedView.getByRole("heading", { name: "Seed 48,362 · 10×" }),
  );
  await clearance(
    page,
    seedView.getByRole("region", { name: "Draw grid", exact: true }),
  );
  await clearance(
    page,
    seedView.getByRole("list", { name: "Winning components" }),
  );
  await walk("symbols-compare");
  await expect(symbolView("compare-symbols")).toBeVisible();
  await walk("symbols-compare", 1);
  await expect(symbolView("compare-fixed")).toBeVisible();
  await walk("reels-reorder");
  await expect(card(page)).toHaveAccessibleName("Change the order of a reel");
  await expect(symbols).toBeHidden();
  const reels = page.locator(".reel-tour-scene");
  const reelView = (target: string) =>
    reels.locator(`[data-reel-tour-target='${target}']`);
  const stop = reelView("reorder")
    .locator('.reel-strip[data-active="true"] .reel-stop')
    .nth(1);
  const reorder = card(page).getByRole("button", {
    name: "Group the cherries",
  });
  const undoReorder = card(page).getByRole("button", { name: "Undo reorder" });
  await clearance(page, reelView("reorder"));
  await expect(stop).toHaveAttribute("aria-label", "Stop 1, Lemon");
  await page.keyboard.press("Tab");
  await expect(reorder).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(undoReorder).toBeFocused();
  await expect(stop).toHaveAttribute("aria-label", "Stop 1, Cherry");
  await page.keyboard.press("Enter");
  await expect(stop).toHaveAttribute("aria-label", "Stop 1, Lemon");
  await activate(reorder);
  await walk("symbols-compare", 1, "back");
  await expect(symbolView("compare-fixed")).toBeVisible();
  await walk("reels-reorder");
  await expect(stop).toHaveAttribute("aria-label", "Stop 1, Lemon");
  await activate(reorder);
  await walk("reels-forecast");
  await expect(
    reelView("forecast").locator('[aria-label="Before reorder"]'),
  ).toContainText("68.75%");
  await expect(
    reelView("forecast").locator('[aria-label="After reorder"]'),
  ).toContainText("65.625%");
  await clearance(page, reelView("forecast"));
  await walk("reels-seed");
  await expect(
    reelView("seed").locator('[aria-label="Submitted reel 2"]'),
  ).toContainText("Window 3 → 0");
  await clearance(
    page,
    reelView("seed").locator('table[aria-label="Wrapped grid"]'),
  );
  await clearance(page, reelView("seed").locator(".reel-detail-strips"));
  await walk("reels-optimize");
  await expect(reelView("optimize")).toContainText("7 draws");
  await expect(reelView("optimize")).toContainText("6 draws");
  await clearance(page, reelView("optimize"));
  await walk("reels-compare");
  const fill = reelView("compare")
    .locator("tr")
    .filter({ hasText: "Observed fill" });
  await expect(fill.locator("td")).toHaveText(["10", "6"]);
  await clearance(page, reelView("compare"));
  const beforeChecks = { ...requests };
  await walk("checks");
  await expect(reels).toBeHidden();
  for (const id of [
    "reels-compare",
    "reels-optimize",
    "reels-seed",
    "reels-forecast",
    "reels-reorder",
  ]) {
    await walk(id, 0, "back");
  }
  await expect(stop).toHaveAttribute("aria-label", "Stop 1, Lemon");
  for (const id of [
    "reels-forecast",
    "reels-seed",
    "reels-optimize",
    "reels-compare",
    "checks",
  ]) {
    await walk(id);
  }
  await expect(
    sample.getByRole("heading", { name: "Pool checks failed" }),
  ).toBeVisible();
  await expect(sample.getByText("5,442 seeds missing")).toBeVisible();
  await expect(sample).toHaveAttribute("data-tour-run-id", shortRunId!);
  expect(requests).toEqual(beforeChecks);
  await walk("checks", 1);
  await expect(
    sample.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  await expect(
    sample.getByText("This pool passed all five checks."),
  ).toBeVisible();
  await expect(sample).toHaveAttribute("data-tour-run-id", optimizedRunId!);
  await expect(sample).toHaveAttribute("data-tour-source-run-id", shortRunId!);
  await clearance(page, sample.locator(".checks-header h2"));
  await walk("export-replay");
  await expect(sample).toBeHidden();
  await walk("checks", 1, "back");
  await expect(
    sample.getByText("This pool passed all five checks."),
  ).toBeVisible();
  expect(requests).toEqual(beforeChecks);
  await walk("export-replay");
  const replayControls = card(page).getByRole("group", {
    name: "Sample replay files",
  });
  const openReplay = replayControls.getByRole("button", {
    name: "Open replay",
  });
  const poolFile = replayControls.getByRole("button", {
    name: "Download pool",
  });
  const diagnosticFile = replayControls.getByRole("button", {
    name: "Download diagnostic",
  });
  const verifyPool = replayControls.getByRole("button", {
    name: "Verify pool example",
  });
  const verifyDiagnostic = replayControls.getByRole("button", {
    name: "Verify diagnostic example",
  });
  const keeping = page.locator(".keeping-scene");
  const keepingView = (target: string) =>
    keeping.locator(`[data-keeping-target='${target}']`);
  await expect(keepingView("export-replay")).toBeVisible();
  expect(requests).toEqual({ runs: 3, search: 1, export: 0, replay: 0 });
  expect(downloads).toBe(0);
  await page.keyboard.press("Tab");
  await expect(poolFile).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(diagnosticFile).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(openReplay).toBeFocused();
  await activate(openReplay);
  await expect(verifyPool).toBeVisible();
  expect(requests).toEqual({ runs: 3, search: 1, export: 0, replay: 0 });
  expect(downloads).toBe(0);

  const replayRoute = "**/api/v1/replay";
  await page.route(replayRoute, () => undefined);
  const pendingReplay = page.waitForRequest(replayRoute);
  const abortedReplay = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/replay"),
  );
  try {
    await activate(verifyDiagnostic);
    await pendingReplay;
    await expect(replayControls.getByRole("status")).toHaveText(
      "Verifying replay…",
    );
    await walk("open-game");
    expect((await abortedReplay).failure()?.errorText).toBe("net::ERR_ABORTED");
  } finally {
    await page.unroute(replayRoute);
  }
  await walk("export-replay", 0, "back");
  await expect(openReplay).toHaveAttribute("aria-expanded", "false");
  await expect(replayControls.getByRole("status")).toHaveCount(0);

  for (const [file, kind, firstSeed] of [
    [poolFile, "pool", 137545],
    [diagnosticFile, "diagnostic", 128505],
  ] as const) {
    const download = page.waitForEvent("download");
    await activate(file);
    const downloaded = await download;
    expect(downloaded.suggestedFilename()).toBe(`midnight-valley-${kind}.json`);
    const bundle: unknown = JSON.parse(
      await readFile(await downloaded.path(), "utf8"),
    );
    expect(bundle).toMatchObject({
      title: "Midnight Valley",
      kind,
      spec: { seed: 48_291, budget: 110_000, poolSize: 100_000 },
    });
    expect(bundle).toHaveProperty("shuffledSeeds.0", firstSeed);
  }
  await activate(openReplay);
  await activate(verifyPool);
  await expect(replayControls.getByRole("status")).toContainText(
    "Pool filled at draw 101,960",
  );
  await activate(verifyDiagnostic);
  await expect(replayControls.getByRole("status")).toContainText(
    "5,442 results missing",
  );
  await walk("open-game");
  await expect(replayControls).toHaveCount(0);
  await expect(keeping.getByText("Signed-in owner example")).toBeVisible();
  const sampleOpenGame = keeping
    .locator("button")
    .filter({ hasText: "Open game" });
  await sampleOpenGame.evaluate((button) => button.focus());
  await expect(primary(page)).toBeFocused();
  await walk("open-game", 1);
  await expect(keepingView("restored-draft")).toContainText("125,000");
  await walk("share-result");
  await walk("share-result", 1);
  await expect(keepingView("sharing-audience")).toContainText(
    "Confirmed audience",
  );
  await walk("share-result", 2);
  await expect(keeping.getByText("Private copy example")).toBeVisible();
  await expect(primary(page)).toHaveText("Finish");
  await activate(primary(page));
  await expect(card(page)).toHaveCount(0);
  const returnButton = page.getByRole("button", { name: "Return to studio" });
  await expect(returnButton).toBeFocused();
  const sampleHeader = page.locator(".guided-sample > header");
  const picker = sampleHeader.getByRole("combobox", {
    name: "Run",
    exact: true,
  });
  const nav = sampleHeader.getByRole("navigation", { name: "Run views" });
  await expect(sampleHeader).toHaveCSS("position", "sticky");
  await expect(sampleHeader).toContainText(/Help.*Explore Solar Ridge/u);
  await expect
    .poll(async () => {
      const heading = await sample
        .getByRole("heading", { name: "Midnight Valley", exact: true })
        .boundingBox();
      const header = await sampleHeader.boundingBox();
      return Boolean(
        heading && header && heading.y >= header.y + header.height,
      );
    })
    .toBe(true);
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole("button", { name: "Checks" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(sample.locator(".checks-header")).toBeInViewport({ ratio: 1 });
  await nav.getByRole("button", { name: "Compare" }).press("Enter");
  await expectReferenceComparison();
  await nav.getByRole("button", { name: "Checks" }).press("Enter");

  expect(requests).toEqual({ runs: 6, search: 1, export: 3, replay: 3 });
  expect(accountWrites).toEqual([]);
  expect(reelRequests).toEqual([]);
  expect(swapRequests).toHaveLength(5);
  expect(runSpecs.slice(0, 3)).toEqual(
    ["tight", "variant-g32", "initial"].map((name) => {
      const run = reference.runs.find((item) => item.name === name);
      expect(run).toBeDefined();
      return {
        seed: reference.seed,
        budget: run?.budget,
        poolSize: reference.poolSize,
        rtpPercent: reference.rtpPercent,
        hitPercent: reference.hitPercent,
        volatility: "medium",
        quotas:
          name === "variant-g32"
            ? { mode: "fixed", counts: reference.quotas }
            : { mode: "fitted" },
        thresholds: run?.thresholds,
      };
    }),
  );
  expect(downloads).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );

  const download = page.waitForEvent("download");
  await sample.getByRole("button", { name: "Export pool JSON" }).press("Enter");
  const path = await (await download).path();
  const bundle: unknown = JSON.parse(await readFile(path, "utf8"));
  expect(bundle).toMatchObject({
    title: "Midnight Valley",
    kind: "pool",
    spec: { seed: 48_291, budget: 110_000, poolSize: 100_000 },
  });
  expect(bundle).toHaveProperty("shuffledSeeds.0", 137545);
  await sample.getByRole("button", { name: "Open replay" }).press("Enter");
  await page
    .getByRole("dialog")
    .getByLabel("Emotiona JSON file")
    .setInputFiles(path);
  await expect(picker.getByRole("option")).toHaveCount(4);
  await picker.selectOption({ label: "Run 3 · 500,000 draws" });
  await nav.getByRole("button", { name: "Buckets" }).press("Enter");
  await expect(
    sample.getByText("Swap history (0)", { exact: true }),
  ).toBeVisible();
  await returnButton.press("Enter");
  await expect(launch).toBeFocused();
  await expect(page).toHaveURL(welcomeUrl);
  expect(accountWrites).toEqual([]);
  await expect(sample).toHaveCount(0);
});

test("uses the tour pan timings and suspends a personal search until return", async ({
  page,
}, info) => {
  test.setTimeout(55_000);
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
  await launchWorkspaceTour(page);
  await show(page, "welcome");
  const personalGeneration = page.locator(
    ".workspace:not(.sample-workspace) .optimize-scrubber input",
  );
  const cursor = await personalGeneration.inputValue();
  expect(Number(cursor)).toBeLessThan(32);
  await reach(page, "first-fill");
  await expect(page.locator(".sample-workspace .playback-toggle")).toHaveText(
    "Resume",
  );
  await reach(page, "first-fill", 3);
  await recordPans(page);
  await next(page, "shortfall");
  await skipExercise(page, "shortfall", 1);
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
  await name.fill("Personal draft");
  await name.press("Enter");
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("345678");
  const launch = page.getByRole("button", { name: "Guided tour", exact: true });
  await launchWorkspaceTour(page);
  await expect(primary(page)).toBeFocused();
  await clearance(page, page.locator(".tour-concept"));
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
