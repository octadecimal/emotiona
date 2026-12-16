import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import reference from "../../../docs/solar-ridge/reference/runs.json" with { type: "json" };
import { backTo, card, next, reach, show, stepButton } from "./tour-steps";

const choices = [
  "Take the full tour",
  "1. What is Emotiona?",
  "2. How it works",
  "3. Fixed Payouts",
  "4. Symbols",
  "5. Reel Strips",
  "6. Check, keep and share",
] as const;
type Section = Exclude<(typeof choices)[number], "Take the full tour">;
const runsRoute = "**/api/v1/runs";

function launcher(page: Page) {
  return page.getByRole("button", { name: "Guided tour", exact: true });
}

async function openWorkspace(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  await expect(launcher(page)).toBeVisible();
}

async function launchSection(page: Page, section: Section) {
  await launcher(page).press("Enter");
  await page
    .getByRole("menuitem", { name: section, exact: true })
    .press("Enter");
  await expect(card(page).locator(".tour-card-header")).toContainText(
    section.replace(/^(\d)\. /, "Section $1 of 6 · "),
  );
  await expect(stepButton(page, "Back")).toHaveCount(0);
}

async function continueTo(page: Page, first: string) {
  await stepButton(page, "Continue to next section").press("Enter");
  await show(page, first);
  await expect(stepButton(page, "Back")).toHaveCount(0);
}

function generationRequests(page: Page) {
  const runs: unknown[] = [];
  const searches: Request[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/runs") runs.push(request.postDataJSON());
    if (path === "/api/v1/search") searches.push(request);
  });
  return { runs, searches };
}

function checkRun(page: Page, kind: "short" | "optimized") {
  return page.locator(`.sample-workspace[data-tour-run="${kind}"]`);
}

async function runId(page: Page, kind: "short" | "optimized") {
  const run = checkRun(page, kind);
  await expect(run).toHaveAttribute("data-tour-run-id", /.+/);
  return (await run.getAttribute("data-tour-run-id")) ?? "";
}

const shortSpec = {
  budget: 110_000,
  thresholds: reference.runs.find(({ name }) => name === "tight")?.thresholds,
};
const variantSpec = {
  budget: 110_000,
  thresholds: reference.runs.find(({ name }) => name === "variant-g32")
    ?.thresholds,
};

async function assertChecksReuse(
  page: Page,
  expected?: { short: string; optimized: string },
) {
  await show(page, "checks");
  await expect(stepButton(page, "Back")).toHaveCount(0);
  const short = await runId(page, "short");
  await next(page, "checks", 1);
  const optimized = await runId(page, "optimized");
  expect(optimized).not.toBe(short);
  await expect(checkRun(page, "optimized")).toHaveAttribute(
    "data-tour-source-run-id",
    short,
  );
  if (expected) expect({ short, optimized }).toEqual(expected);
  await backTo(page, "checks");
  await expect(checkRun(page, "short")).toHaveAttribute(
    "data-tour-run-id",
    short,
  );
  await next(page, "checks", 1);
  await expect(checkRun(page, "optimized")).toHaveAttribute(
    "data-tour-run-id",
    optimized,
  );
  await expect(checkRun(page, "optimized")).toHaveAttribute(
    "data-tour-source-run-id",
    short,
  );
}

test("opens the guide chooser without leaving the workspace and restores focus", async ({
  page,
}) => {
  await openWorkspace(page);
  const trigger = launcher(page);
  await trigger.focus();
  await page.keyboard.press("ArrowUp");
  const menu = page.getByRole("menu", { name: "Guided tour" });
  await expect(menu.getByRole("menuitem")).toHaveText([...choices]);
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await expect(menu.getByRole("menuitem", { name: choices[6] })).toBeFocused();
  await expect(
    page.locator(".current-game").getByText("Solar Ridge", { exact: true }),
  ).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press("Home");
  await expect(menu.getByRole("menuitem", { name: choices[0] })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await show(page, "welcome");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("Welcome launches full mode directly and Back crosses section boundaries", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio/0");
  const welcome = page.getByRole("button", {
    name: "Take the guided tour",
    exact: true,
  });
  await welcome.press("Enter");
  await show(page, "welcome");
  await expect(page.getByRole("menu", { name: "Guided tour" })).toHaveCount(0);
  await next(page, "pool");
  await next(page, "workflow");
  await expect(stepButton(page, "Finish")).toHaveCount(0);
  await next(page, "seeds");
  await backTo(page, "workflow");
  await stepButton(page, "Skip tour").press("Enter");
  await expect(welcome).toBeFocused();
});

test("starts every standalone section at prompt one and stops at its section boundary", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openWorkspace(page);
  const starts = [
    [choices[1], "welcome", "3"],
    [choices[2], "seeds", "4"],
    [choices[3], "goal", undefined],
    [choices[4], "symbols-configure", undefined],
    [choices[5], "reels-reorder", undefined],
    [choices[6], "checks", undefined],
  ] as const;
  for (const [section, prompt, total] of starts) {
    await launchSection(page, section);
    await show(page, prompt);
    const progress = card(page).getByRole("progressbar", {
      name: "Section progress",
    });
    await expect(progress).toHaveAttribute("aria-valuenow", "1");
    if (total) await expect(progress).toHaveAttribute("aria-valuemax", total);
    await stepButton(page, "Skip tour").press("Enter");
    await expect(launcher(page)).toBeFocused();
  }
  await launchSection(page, choices[1]);
  await reach(page, "workflow");
  await expect(stepButton(page, "Continue to next section")).toBeVisible();
  await stepButton(page, "Finish").press("Enter");
  await expect(launcher(page)).toBeFocused();
  await launchSection(page, choices[1]);
  await reach(page, "workflow");
  await continueTo(page, "seeds");
  await reach(page, "genetic-search");
  await continueTo(page, "goal");
  await stepButton(page, "Skip tour").press("Enter");
  await expect(launcher(page)).toBeFocused();
});

for (const section of [choices[3], choices[4], choices[5], choices[6]]) {
  test(`preserves the Checks pair when starting from ${section}`, async ({
    page,
  }) => {
    test.setTimeout(100_000);
    await openWorkspace(page);
    const requests = generationRequests(page);
    await launchSection(page, section);
    let earlier: { short: string; optimized: string } | undefined;
    if (section === choices[3]) {
      await reach(page, "first-fill");
      const short = await runId(page, "short");
      await reach(page, "compare", 1);
      const optimized = await runId(page, "optimized");
      await expect(checkRun(page, "optimized")).toHaveAttribute(
        "data-tour-source-run-id",
        short,
      );
      earlier = { short, optimized };
      await reach(page, "swap");
      await continueTo(page, "symbols-configure");
    }
    if (section === choices[3] || section === choices[4]) {
      await reach(page, "symbols-compare", 1);
      await continueTo(page, "reels-reorder");
    }
    if (section !== choices[6]) {
      await reach(page, "reels-compare");
      requests.runs.length = 0;
      requests.searches.length = 0;
      await continueTo(page, "checks");
    }

    await assertChecksReuse(page, earlier);
    expect(requests.runs).toMatchObject(
      earlier ? [] : [shortSpec, variantSpec],
    );
    expect(requests.runs).toHaveLength(earlier ? 0 : 2);
    expect(requests.searches).toEqual([]);
    if (section === choices[6]) {
      await reach(page, "share-result", 2);
      await expect(stepButton(page, "Continue to next section")).toHaveCount(0);
      await stepButton(page, "Finish").press("Enter");
    } else {
      await stepButton(page, "Skip tour").press("Enter");
    }
    await expect(launcher(page)).toBeFocused();
  });
}

test("retries a failed Checks variant without generating the short run again", async ({
  page,
}) => {
  await openWorkspace(page);
  const requests = generationRequests(page);
  let requestsServed = 0;
  await page.route(runsRoute, async (route) => {
    if (++requestsServed !== 2) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 503,
      json: {
        error: {
          code: "service_busy",
          message: "The variant could not be generated.",
        },
      },
    });
  });
  await launcher(page).press("Enter");
  await page.getByRole("menuitem", { name: choices[6] }).press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Guided tour paused" });
  const retry = dialog.getByRole("button", { name: "Retry step" });
  await expect(retry).toBeFocused();
  expect(requests.runs).toHaveLength(2);
  await retry.press("Enter");
  await assertChecksReuse(page);
  expect(requests.runs).toMatchObject([shortSpec, variantSpec, variantSpec]);
  expect(requests.runs).toHaveLength(3);
  expect(requests.searches).toEqual([]);
});

test("Skip tour cancels pending Checks setup and restores the launcher", async ({
  page,
}) => {
  await openWorkspace(page);
  await page.route(runsRoute, () => undefined);
  const submitted = page.waitForRequest(runsRoute);
  const cancelled = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/v1/runs"),
  );
  try {
    await launcher(page).press("Enter");
    await page.getByRole("menuitem", { name: choices[6] }).press("Enter");
    expect((await submitted).postDataJSON() as unknown).toMatchObject(
      shortSpec,
    );
    await page
      .getByRole("alertdialog", { name: "Preparing guided tour" })
      .getByRole("button", { name: "Skip tour" })
      .press("Enter");
    await expect(launcher(page)).toBeFocused();
    expect((await cancelled).failure()?.errorText).toBe("net::ERR_ABORTED");
    await expect(card(page)).toHaveCount(0);
  } finally {
    await page.unroute(runsRoute);
  }
  await launchSection(page, choices[6]);
  await assertChecksReuse(page);
});
