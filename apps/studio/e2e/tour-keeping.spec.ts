import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  backTo,
  card,
  next,
  reach,
  show,
  skipExercise,
  stepButton,
} from "./tour-steps";

const preview = "/tour-keeping.html";

function trackSideEffects(page: Page) {
  const api: string[] = [];
  const downloads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) api.push(`${request.method()} ${path}`);
  });
  page.on("download", (download) =>
    downloads.push(download.suggestedFilename()),
  );
  return { api, downloads };
}

function isReplay(request: Request) {
  return new URL(request.url()).pathname === "/api/v1/replay";
}

async function reachVerification(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  await page.getByRole("button", { name: "Guided tour" }).press("Enter");
  await page
    .getByRole("menuitem", { name: "6. Check, keep and share" })
    .press("Enter");
  await show(page, "checks");
  await skipExercise(page, "checks", 1);
  await next(page, "export-replay");
}

test("keeps failed and expired pool attempts out of the recap and verifies on explicit retry", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  let responses = 0;
  await page.route("**/api/v1/replay", async (route) => {
    responses++;
    if (responses > 2) {
      await route.continue();
      return;
    }
    const expired = responses === 2;
    await route.fulfill({
      status: expired ? 401 : 503,
      json: {
        error: {
          code: expired ? "unauthenticated" : "service_busy",
          message: "Verification unavailable.",
          path: null,
        },
      },
    });
  });
  await reachVerification(page);
  for (const expected of [
    "Verification unavailable.",
    "Your session expired.",
  ]) {
    const previous = effects.api.slice();
    await stepButton(page, "Open replay").press("Enter");
    await expect(stepButton(page, "Verify pool")).toBeFocused();
    expect(effects.api).toEqual(previous);
    await stepButton(page, "Verify pool").press("Enter");
    const paused = page.getByRole("alertdialog", {
      name: "Guided tour paused",
    });
    await expect(paused).toContainText(expected);
    await paused.getByRole("button", { name: "Retry step" }).press("Enter");
    await show(page, "export-replay");
  }

  await stepButton(page, "Open replay").press("Enter");
  await stepButton(page, "Verify pool").press("Enter");
  await show(page, "open-game");
  await expect(card(page)).toContainText("Verified pool replay");
  await backTo(page, "export-replay");
  await expect(stepButton(page, "Try again")).toBeVisible();
  await next(page, "open-game");
  await reach(page, "share-result", 2);
  const recap = card(page).getByRole("list", { name: "Visit recap" });
  await expect(recap).toContainText("Pool replay verified");
  await expect(recap).toContainText(
    "Example · Better odds passed all five checks",
  );
  await expect(recap.getByRole("listitem")).toHaveCount(1);
  expect(
    effects.api.filter((request) => request === "POST /api/v1/replay"),
  ).toHaveLength(3);
  expect(effects.downloads).toEqual([]);
  expect(
    effects.api.filter(
      (request) =>
        ![
          "POST /api/v1/plan",
          "POST /api/v1/runs",
          "POST /api/v1/export",
          "POST /api/v1/replay",
        ].includes(request) && /^(POST|PUT|PATCH|DELETE) /.test(request),
    ),
  ).toEqual([]);
});

test("aborts an explicit pool verification when skipping and gives no verification credit", async ({
  page,
}) => {
  await reachVerification(page);
  await page.route("**/api/v1/replay", () => undefined);
  try {
    await stepButton(page, "Open replay").press("Enter");
    const pending = page.waitForRequest(isReplay);
    const abandoned = page.waitForEvent("requestfailed", {
      predicate: isReplay,
    });
    await stepButton(page, "Verify pool").press("Enter");
    await pending;
    await skipExercise(page, "open-game");
    expect((await abandoned).failure()?.errorText).toMatch(/abort/i);
    await expect(card(page)).toContainText(
      "Example. Pool verification was skipped.",
    );
    await reach(page, "share-result", 2);
    await expect(
      card(page).getByRole("list", { name: "Visit recap" }),
    ).toContainText("Pool verification skipped");
  } finally {
    await page.unroute("**/api/v1/replay");
  }
});

test("offers explicit diagnostic downloads and replay without completing the pool exercise", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await reachVerification(page);
  await stepButton(page, "Open replay").press("Enter");
  expect(
    effects.api.filter((request) => /\/(export|replay)$/.test(request)),
  ).toEqual([]);
  const downloaded = page.waitForEvent("download");
  await stepButton(page, "Download diagnostic").press("Enter");
  expect((await downloaded).suggestedFilename()).toBe(
    "midnight-valley-diagnostic.json",
  );
  await stepButton(page, "Verify diagnostic").press("Enter");
  await expect(
    card(page).getByRole("heading", { name: "Verified diagnostic replay" }),
  ).toBeVisible();
  await expect(card(page)).toContainText("5,442 results missing");
  await show(page, "export-replay");
  await skipExercise(page, "open-game");
  await expect(card(page)).toContainText("Pool verification was skipped");
});

test("opens the replay file lesson as a temporary example", async ({
  page,
}) => {
  await page.goto(preview);
  await expect(
    page.getByRole("heading", { name: "Export and reopen a run" }),
  ).toBeVisible();
  await expect(page.getByText("Midnight Valley 1 of 3")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download pool" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download diagnostic" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open replay" }),
  ).toBeInViewport({ ratio: 1 });
});

test("guided replay controls stay in the keyboard-accessible guide with the scene inactive", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await page.goto(`${preview}?guided`);
  const initialAddress = page.url();
  const guide = page.getByRole("region", { name: "Guided tour" });
  const pool = guide.getByRole("button", {
    name: "Download pool",
    exact: true,
  });
  await expect(pool).toBeVisible();
  await expect(
    guide.getByRole("heading", { name: "Export and reopen a run" }),
  ).toBeFocused();
  await expect(
    page.getByText("100,000 planned · 100,000 kept", { exact: true }),
  ).toBeVisible();
  expect(effects).toEqual({ api: [], downloads: [] });

  await page.keyboard.press("Tab");
  await expect(pool).toBeFocused();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  expect((await download).suggestedFilename()).toBe(
    "midnight-valley-pool.json",
  );
  await page.keyboard.press("Tab");
  await expect(
    guide.getByRole("button", { name: "Download diagnostic" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    guide.getByRole("button", { name: "Open replay" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(
    guide.getByRole("button", { name: "Verify pool example" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    guide.getByRole("button", { name: "Verify diagnostic example" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(guide.getByRole("status")).toContainText(
    "94,558 of 100,000 kept",
  );
  if ((page.viewportSize()?.width ?? 0) === 320) {
    expect((await guide.boundingBox())?.height).toBeLessThanOrEqual(530);
  }
  const next = guide.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.press("Enter");
  await expect(
    guide.getByRole("heading", { name: "Pick up where you left off" }),
  ).toBeFocused();
  const background = page.getByRole("button", {
    name: "Open game",
    exact: true,
  });
  await background.evaluate((button) => button.focus());
  await expect(
    guide.getByRole("heading", { name: "Pick up where you left off" }),
  ).toBeFocused();
  await background.scrollIntoViewIfNeeded();
  const bounds = await background.boundingBox();
  if (!bounds) throw new Error("The visible sample action is missing.");
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await expect(background).toHaveAttribute("aria-expanded", "false");
  await expect(pool).toHaveCount(0);
  await guide.getByRole("button", { name: "Back" }).press("Enter");
  await expect(
    guide.getByRole("heading", { name: "Export and reopen a run" }),
  ).toBeFocused();
  await expect(
    guide.getByRole("button", { name: "Open replay" }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(guide.getByRole("status")).toHaveCount(0);
  await expect(page).toHaveURL(initialAddress);
  expect(effects).toEqual({
    api: [
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/replay",
    ],
    downloads: ["midnight-valley-pool.json"],
  });
});

test("leaving the guided replay card aborts a pending export before download", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  const isExport = (request: Request) =>
    new URL(request.url()).pathname === "/api/v1/export";
  let unblock: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/v1/export", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto(`${preview}?guided`);
    const guide = page.getByRole("region", { name: "Guided tour" });
    const download = guide.getByRole("button", { name: "Download diagnostic" });
    await expect(download).toBeVisible();
    const exporting = page.waitForRequest(isExport);
    await download.press("Enter");
    await exporting;
    await expect(guide.getByRole("status")).toHaveText("Preparing export…");
    const aborted = page.waitForEvent("requestfailed", { predicate: isExport });
    await guide
      .getByRole("button", { name: "Next", exact: true })
      .press("Enter");
    await expect(
      guide.getByRole("heading", { name: "Pick up where you left off" }),
    ).toBeFocused();
    unblock?.();
    expect((await aborted).failure()?.errorText).toMatch(/abort/i);
    expect(effects).toEqual({
      api: ["POST /api/v1/runs", "POST /api/v1/export"],
      downloads: [],
    });
  } finally {
    unblock?.();
  }
});

test("the guide demonstrates the restored draft and reader copy with keyboard navigation alone", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await page.goto(preview);
  const initialAddress = page.url();
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  async function press(name: string) {
    await expect(button(name)).toBeEnabled();
    await button(name).press("Enter");
  }
  await expect(heading("Export and reopen a run")).toBeFocused();
  const before = await page.evaluate(() => ({
    history: history.length,
    session: { ...sessionStorage },
    local: { ...localStorage },
  }));
  await page.keyboard.press("Tab");
  await expect(button("Return")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("Next")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(heading("Pick up where you left off")).toBeFocused();
  await expect(page.getByText("Midnight Valley 2 of 3")).toBeVisible();
  await expect(heading("Signed-out example")).toBeVisible();
  await expect(heading("Signed-in owner example")).toBeVisible();
  await expect(heading("Targets draft restored")).toHaveCount(0);
  await press("Restore draft");
  await expect(heading("Pick up where you left off")).toBeFocused();
  await expect(heading("Targets draft restored")).toBeVisible();
  await expect(page.getByText(/Candidate budget 125,000/)).toBeVisible();
  const run = page.getByRole("combobox", { name: "Run" });
  await expect(run.getByRole("option")).toHaveText([
    "Select a run",
    "Run 1 · Diagnostic",
    "Run 2 · Pool",
  ]);
  await press("Back");
  await expect(heading("Targets draft restored")).toHaveCount(0);
  await expect(heading("Pick up where you left off")).toBeFocused();
  await press("Restore draft");
  await press("Next");

  await expect(heading("Share a result")).toBeFocused();
  await expect(page.getByText("Midnight Valley 3 of 3")).toBeVisible();
  await expect(button("Game Settings")).toBeVisible();
  await press("See audience");
  await expect(heading("Share a result")).toBeFocused();
  await expect(page.getByText(/public.*confirmed audience/i)).toBeVisible();
  await press("See reader view");
  await expect(heading("Share a result")).toBeFocused();
  await expect(heading("Signed-in public reader example")).toBeVisible();
  await expect(heading("Private copy example")).toBeVisible();
  await expect(page.getByText(/1 run · owned by example-reader/)).toBeVisible();
  await expect(heading("Targets draft restored")).toHaveCount(0);

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    width: document.documentElement.scrollWidth,
    controls: Array.from(
      document.querySelectorAll("nav[aria-label='Tour navigation'] button"),
      (item) => item.getBoundingClientRect().height,
    ),
  }));
  expect(dimensions.width).toBe(dimensions.viewport);
  expect(dimensions.controls.every((height) => height >= 44)).toBe(true);
  await press("Finish");
  await expect(button("Restart example")).toBeFocused();
  await expect(heading("Private copy example")).toHaveCount(0);
  await press("Restart example");
  await expect(heading("Export and reopen a run")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(heading("Sample cleared")).toBeVisible();
  await expect(button("Restart example")).toBeFocused();
  await expect(page).toHaveURL(initialAddress);
  expect(
    await page.evaluate(() => ({
      history: history.length,
      session: { ...sessionStorage },
      local: { ...localStorage },
    })),
  ).toEqual(before);
  expect(effects).toEqual({ api: [], downloads: [] });
});

test("only downloads on request and reopens both files through the current replay verifier", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await page.goto(preview);
  const initialAddress = page.url();
  await page.getByRole("button", { name: "Open replay" }).click();
  const examples = [
    {
      kind: "pool",
      count: 100_000,
      evidence: "Pool filled at draw 101,960",
      fingerprint:
        "cc5545760ae7bcd8e21455c2998ed6a30456defd4b067ee8dd23262746223a70",
    },
    {
      kind: "diagnostic",
      count: 94_558,
      evidence: "5,442 results missing",
      fingerprint:
        "2eb96854d56db14e53a9cec2ca48b40b26f062ff8faadd42ed2af0e388d37289",
    },
  ];
  expect(effects).toEqual({ api: [], downloads: [] });
  for (const { kind, count, evidence, fingerprint } of examples) {
    const requestedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: `Download ${kind}` }).click();
    const download = await requestedDownload;
    expect(download.suggestedFilename()).toBe(`midnight-valley-${kind}.json`);
    const file = await readFile(await download.path(), "utf8");
    const bundle: unknown = JSON.parse(file);
    expect(bundle).toMatchObject({
      kind,
      fingerprint,
      title: "Midnight Valley",
    });
    const replay = page.waitForRequest(isReplay);
    await page.getByRole("button", { name: `Verify ${kind} example` }).click();
    expect((await replay).postData()).toBe(file);
    await expect(
      page.getByRole("heading", { name: `Verified ${kind} replay` }),
    ).toBeVisible();
    const result = page.getByRole("status");
    await expect(result).toContainText(
      `${count.toLocaleString("en-US")} of 100,000 kept`,
    );
    await expect(result).toContainText(evidence);
    await expect(result).toContainText("Seed 48,291 · 110,000 draws");
    await expect(page).toHaveURL(initialAddress);
  }
  expect(effects).toEqual({
    api: [
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/replay",
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/replay",
    ],
    downloads: ["midnight-valley-pool.json", "midnight-valley-diagnostic.json"],
  });
});

test("aborts an unfinished verification on exit and restarts with no replay or download", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  let unblock: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/v1/replay", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto(preview);
    await page.getByRole("button", { name: "Open replay" }).click();
    const request = page.waitForRequest(isReplay);
    await page.getByRole("button", { name: "Verify pool example" }).click();
    await request;
    await expect(page.getByRole("status")).toHaveText("Verifying replay…");
    const aborted = page.waitForEvent("requestfailed", { predicate: isReplay });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Pick up where you left off" }),
    ).toBeFocused();
    unblock?.();
    expect((await aborted).failure()?.errorText).toMatch(/abort/i);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Export and reopen a run" }),
    ).toBeFocused();
    await expect(
      page.getByRole("button", { name: "Open replay" }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("status")).toHaveCount(0);
    await page.getByRole("button", { name: "Return" }).click();
    await expect(
      page.getByRole("heading", { name: "Sample cleared" }),
    ).toBeVisible();
    expect(effects).toEqual({
      api: ["POST /api/v1/runs", "POST /api/v1/export", "POST /api/v1/replay"],
      downloads: [],
    });
  } finally {
    unblock?.();
  }
});

test.describe("signed-out preview", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("offers sign-in after an explicit file action and keeps account examples local", async ({
    page,
  }) => {
    const effects = trackSideEffects(page);
    await page.goto(preview);
    const initialAddress = page.url();
    await page.getByRole("button", { name: "Download pool" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Sign in to use the sample files",
    );
    await expect(
      page.getByRole("link", { name: "Sign in in a new tab" }),
    ).toHaveAttribute("href", "/sign-in");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Open game", exact: true }).click();
    await page
      .getByRole("button", { name: "Midnight Valley · Private" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Targets draft restored" }),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Run" })
      .selectOption({ label: "Run 1 · Diagnostic" });
    await expect(page.getByText(/94,558 of 100,000 kept/)).toBeVisible();
    await page.getByRole("button", { name: "Restore draft" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Game Settings" }).click();
    await expect(page.getByText(/public.*confirmed audience/i)).toBeVisible();
    await page.getByRole("button", { name: "Copy run" }).click();
    await expect(
      page.getByRole("heading", { name: "Private copy example" }),
    ).toBeVisible();
    await expect(page).toHaveURL(initialAddress);
    expect(effects).toEqual({ api: ["POST /api/v1/runs"], downloads: [] });
  });
});
