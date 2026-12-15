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

function card(page: Page) {
  return page.locator(".tour-card[data-tour-stop]");
}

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
    card(page).getByRole("button", { name: "Start the first run" }),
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

async function show(page: Page, id: string, targetIndex = 0) {
  const dialog = card(page);
  await expect(dialog).toHaveAttribute("data-tour-stop", id);
  await expect(dialog).toHaveAttribute("data-tour-target", String(targetIndex));
  await expect(dialog).toBeVisible();
}

function primary(page: Page) {
  return card(page).locator(".tour-card-actions .button-primary");
}

async function next(page: Page, id: string, targetIndex = 0) {
  await primary(page).press("Enter");
  await show(page, id, targetIndex);
}

async function backTo(page: Page, id: string, targetIndex = 0) {
  await card(page)
    .getByRole("button", { name: "Back", exact: true })
    .press("Enter");
  await show(page, id, targetIndex);
}

async function reach(page: Page, id: string, targetIndex = 0) {
  const seen = new Set<string>();
  const dialog = card(page).and(page.locator(":visible"));
  for (;;) {
    await expect(dialog).toBeVisible();
    const stop = await dialog.getAttribute("data-tour-stop");
    const index = await dialog.getAttribute("data-tour-target");
    const key = `${stop}:${index}`;
    if (stop === id && index === String(targetIndex)) return;
    if (seen.has(key))
      throw new Error(`The tour stalled at ${key} on the way to ${id}`);
    seen.add(key);
    const label = await primary(page).innerText();
    await primary(page).press("Enter");
    await expect(
      dialog.getByRole("button", { name: label, exact: true }),
    ).toHaveCount(0);
  }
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
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  const skip = dialog.getByRole("button", { name: "Skip tour" });
  const errors = [
    ["runs", "first-fill", 0],
    ["search", "search", 0],
    ["runs", "compare", 0],
    ["compare", "compare", 1],
  ] as const;

  for (const [endpoint, id, index] of errors) {
    const route = `**/api/v1/${endpoint}`;
    await page.route(route, (request) =>
      request.fulfill({
        status: 503,
        json: {
          error: { code: "service_busy", message: "The service is busy." },
        },
      }),
    );
    await primary(page).press("Enter");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(retry).toBeFocused();
    await page.unroute(route);
    await retry.press("Enter");
    await show(page, id, index);
    if (id === "first-fill") await reach(page, "shortfall", 1);
    if (id === "search") await next(page, "search", 1);
  }
  await expect(page.locator(".compare-summary")).toContainText("101,960");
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
  const tightRun = "**/api/v1/runs";
  await page.route(tightRun, () => undefined);
  const pending = page.waitForRequest(tightRun);
  const aborted = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/runs"),
  );
  try {
    await primary(page).press("Enter");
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
  await reachExercise(page);
  await next(page, "first-fill");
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
      error: { code: "service_busy", message: "The service is busy." },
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
  await page.unroute(planRoute);
  await retry.press("Enter");
  await show(page, "plan");
  await reach(page, "shortfall", 1);
  await page.route(searchRoute, (route) => route.fulfill(error));
  await primary(page).press("Enter");
  await expect(retry).toBeFocused();
  await dialog.getByRole("button", { name: "Skip tour" }).press("Enter");
  await expect(launch).toBeFocused();
  await page.unroute(searchRoute);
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
  await walk("plan");
  await expect(sample.getByText("196,667", { exact: true })).toBeVisible();
  await expect(
    sample.getByRole("row", { name: /100×\+ 150× 59/ }),
  ).toBeVisible();
  await walk("first-fill");
  const slider = sample.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveAttribute("max", "110000");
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
  if (phone) {
    await resume.tap();
    await pause.tap();
    await scrub.press("Home");
    await expect(slider).toHaveValue("0");
    await scrub.tap();
    await expect
      .poll(async () => Number(await slider.inputValue()))
      .toBeGreaterThan(0);
  } else {
    await resume.press("Enter");
    await pause.press("Enter");
  }
  await expect(resume).toBeVisible();
  await scrub.press("Home");
  await scrub.press("ArrowRight");
  await expect(slider).toHaveValue("1");
  await walk("first-fill", 1);
  await expect(slider).toHaveValue("90095");
  await expect(
    sample.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  const retained = sample
    .locator(".playback-metrics > div")
    .filter({ hasText: "Retained" })
    .getByRole("definition");
  await expect(retained).toHaveText("90,095");
  await walk("first-fill", 2);
  await expect(slider).toHaveValue("90096");
  await expect(sample.locator(".playback-seed-current")).toContainText(
    "Discarded",
  );
  await expect(retained).toHaveText("90,095");
  await backTo(page, "first-fill", 1);
  await expect(slider).toHaveValue("90095");
  await walk("first-fill", 2);
  await walk("shortfall");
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
  await walk("shortfall", 1);
  const bucket = sample.getByRole("group", { name: "Selected bucket" });
  for (const value of ["3×", "4,154", "4,200"])
    await expect(bucket).toContainText(value);

  await walk("search");
  await expect(
    sample.getByRole("heading", { name: "Supply fitness" }),
  ).toBeVisible();
  await clearance(page, sample.locator(".optimize-chart"));
  await walk("search", 1);
  await expect(
    sample.getByRole("slider", { name: "Select generation" }),
  ).toHaveValue("32");
  await expect(sample.getByText("100,348", { exact: true })).toBeVisible();
  await expect(card(page)).toContainText("estimated");
  await walk("compare");
  await expect(sample.getByRole("status")).toContainText(
    "Pool filled at draw 101,960",
  );
  await backTo(page, "search", 1);
  await expect(sample.getByText("100,348", { exact: true })).toBeVisible();
  await walk("compare");
  await walk("compare", 1);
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
  await clearance(page, activeFill);
  await walk("compare", 2);
  const runGuide = card(page).getByRole("combobox", {
    name: "Run",
    exact: true,
  });
  await runGuide.selectOption("short");
  await expect(slider).toHaveValue("110000");
  await expect(sample.getByRole("status")).toContainText("5,442");
  await runGuide.selectOption("optimized");
  await expect(slider).toHaveValue("101960");

  await walk("bucket");
  await expect(bucket).toContainText("140 (0.028%)");
  await expect(bucket).toContainText("59 (0.059%)");
  await walk("bucket", 1);
  const candidates = sample.getByRole("table", {
    name: /candidates in draw order/i,
  });
  const filters = sample.getByRole("group", { name: "Filter candidates" });
  await expect(
    filters.getByRole("button", { name: "Discarded" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    candidates.getByRole("cell", { name: "Retained", exact: true }),
  ).toHaveCount(0);
  await walk("bucket", 2);
  await expect(
    filters.getByRole("button", { name: "Retained" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    candidates.getByRole("row", { name: /50,430 2,140 Retained/ }),
  ).toBeInViewport();
  await walk("bucket", 3);
  await expect(slider).toHaveValue("2140");
  await expect(sample.locator(".playback-seed-current")).toContainText(
    "Seed #50,430 · 150×",
  );

  await walk("swap");
  const swap = card(page).getByRole("button", {
    name: "Swap seeds",
    exact: true,
  });
  const undo = card(page).getByRole("button", { name: "Undo last swap" });
  const history = sample.getByRole("list", { name: "Applied swaps" });
  await expect(undo).toBeDisabled();
  await swap.press("Enter");
  await expect(history).toHaveText("50,430 → 256,902");
  await expect(bucket).toContainText("59 (0.059%)");
  await undo.press("Enter");
  await expect(card(page).getByRole("status")).toHaveText("Last swap undone.");
  await expect(history).toHaveCount(0);
  await swap.press("Enter");
  await expect(history).toBeVisible();
  await walk("bucket", 3, "back");
  await walk("swap");
  await expect(
    sample.getByText("Swap history (0)", { exact: true }),
  ).toBeVisible();
  await expect(undo).toBeDisabled();

  const swapRoute = "**/api/v1/swaps";
  await page.route(swapRoute, () => undefined);
  const pendingSwap = page.waitForRequest(swapRoute);
  const abortedSwap = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/swaps"),
  );
  try {
    await swap.press("Enter");
    await pendingSwap;
    await walk("bucket", 3, "back");
    expect((await abortedSwap).failure()?.errorText).toBe("net::ERR_ABORTED");
  } finally {
    await page.unroute(swapRoute);
  }
  await walk("swap");
  await expect(
    sample.getByText("Swap history (0)", { exact: true }),
  ).toBeVisible();
  await swap.press("Enter");
  await expect(history).toBeVisible();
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
  await walk("checks", 1);
  await expect(
    sample.getByRole("heading", { name: "Targets met" }),
  ).toBeVisible();
  await expect(
    sample.getByText("This pool passed all five checks."),
  ).toBeVisible();
  await clearance(page, sample.locator(".checks-header h2"));
  await walk("export-replay");
  await expect(sample).toBeHidden();
  await walk("checks", 1, "back");
  await expect(
    sample.getByText("This pool passed all five checks."),
  ).toBeVisible();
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
  await launch.press("Enter");
  await show(page, "welcome");
  const personalGeneration = page.locator(
    ".workspace:not(.sample-workspace) .optimize-scrubber input",
  );
  const cursor = await personalGeneration.inputValue();
  expect(Number(cursor)).toBeLessThan(32);
  await reach(page, "first-fill");
  await expect(page.locator(".sample-workspace .playback-toggle")).toHaveText(
    "Pause",
  );
  await reach(page, "first-fill", 2);
  await recordPans(page);
  await next(page, "shortfall");
  await next(page, "shortfall", 1);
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
  await launch.press("Enter");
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
