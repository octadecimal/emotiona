import { expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { ReelRunSpec } from "../src/reels/draft/wire";
import type { AppendRun } from "../src/games/client";

test.use({
  baseURL: `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`,
  storageState: { cookies: [], origins: [] },
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const model = (page: Page) =>
  page.getByRole("combobox", { name: "Generation model" });
const history = (page: Page) =>
  page.getByRole("combobox", { name: "Run", exact: true });
const entry = (page: Page, label: string) =>
  history(page).getByRole("option", { name: new RegExp(label, "u") });
const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const region = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const settings = (page: Page) =>
  page.getByRole("dialog", { name: "Game settings", exact: true });

async function signIn(page: Page, username: string) {
  await page.goto("/studio/0");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await expect(
    page.getByRole("heading", { name: /Welcome (back|to Emotiona Studio)/u }),
  ).toBeVisible();
}

function account(info: TestInfo, role: "saved" | "reader") {
  return `mixed-${role}-${info.project.name === "desktop" ? "desktop" : "phone"}`;
}

async function create(page: Page, title: string, info: TestInfo) {
  await signIn(page, account(info, "saved"));
  await page
    .getByRole("button", { name: /Create your game|^New game$/iu })
    .click();
  await field(page, "Game name").fill(title);
  await page.getByRole("radio", { name: /^Private/u }).check();
  await button(page, "Create game").click();
  await expect(page).toHaveURL(/\/games\/[a-f0-9-]{36}$/u);
  return page.url();
}

async function openSettings(page: Page) {
  await page.getByRole("button", { name: /^Game settings/u }).click();
  await expect(
    settings(page).getByText("Saved", { exact: true }),
  ).toBeVisible();
}

async function expectSaved(page: Page) {
  await openSettings(page);
  await settings(page).getByRole("button", { name: "Close" }).click();
}

async function apply(page: Page) {
  const action = button(page, "Apply draft");
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page.getByText("Draft applied.", { exact: true })).toBeVisible();
}

async function generate(page: Page, ordinal: number) {
  const action = button(page, "Generate");
  await expect(action).toBeEnabled();
  await action.click();
  await expect(entry(page, `^Run ${ordinal} ·`)).toBeAttached();
  return history(page).inputValue();
}

async function selectReel(page: Page, column: number) {
  const select = page.getByRole("combobox", { name: "Edit reel" });
  if (await select.isVisible()) await select.selectOption(String(column));
  return region(page, `Reel ${column}`);
}

async function noOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
}

function reelResponse(page: Page, operation: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v3/" + operation &&
      response.request().method() === "POST",
  );
}

async function enterRunSetting(page: Page, name: string, value: string) {
  const input = page.getByRole("spinbutton", { name, exact: true });
  await input.fill(value);
  await input.blur();
}

test("restores unfinished reel edits, compares forecasts, and generates from all three models", async ({
  page,
  isMobile,
}, info) => {
  test.slow();
  const url = await create(page, "Three model authoring", info);
  await enterRunSetting(page, "Candidate budget", "25");
  const fixed = await generate(page, 1);
  await button(page, "Edit targets").click();
  await model(page).selectOption("Symbols");
  await enterRunSetting(page, "Candidate budget", "200");
  await enterRunSetting(page, "Retained pool size", "10");
  const symbols = await generate(page, 2);
  await button(page, "Edit targets").click();

  await expect(
    model(page).getByRole("option", { name: "Reel strips" }),
  ).toBeAttached();
  await model(page).selectOption({ label: "Reel strips" });
  await expect(
    page.getByRole("heading", { name: "5×3 Lines starter" }),
  ).toBeVisible();
  const current = region(page, "Current draft forecast");
  const baseline = region(page, "Baseline forecast");
  await expect(current).toContainText("168.75%");
  await button(page, "Pin current forecast").click();
  await expect(baseline).toContainText("Pinned");
  const reel = await selectReel(page, 1);
  if (isMobile) {
    await expect(region(page, "Reel 2")).toBeHidden();
    expect(
      await page.evaluate(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
    ).toBe(true);
    await reel.getByRole("button", { name: "Previous window stop" }).tap();
  } else {
    await reel
      .getByRole("button", { name: "Previous window stop" })
      .press("Enter");
  }
  await expect(reel).toContainText("Window 5 → 1");
  const stops = reel.getByRole("button", { name: /^Stop /u });
  await stops.first().press("End");
  await expect(stops.last()).toBeFocused();
  await button(page, "Move up").press("Enter");
  await expect(stops.nth(4)).toBeFocused();
  if (isMobile) {
    await expect(
      page.getByRole("table", { name: "Visible grid" }),
    ).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        stops.nth(4).evaluate((stop) => {
          const preview = document.querySelector(".reel-preview");
          return (
            stop.getBoundingClientRect().top >=
            (preview?.getBoundingClientRect().bottom ?? 0)
          );
        }),
      )
      .toBe(true);
  }
  await expect(stops.last()).toHaveAccessibleName("Stop 5, A");
  await expect(current).toContainText("Exact joint forecast");
  await expect(baseline).toContainText("Pinned");
  await expect(page.getByText(/^Change from baseline/u)).toContainText(
    /Multi-line hits [+-]/u,
  );
  await noOverflow(page);
  await button(page, "Undo").click();

  await page.getByRole("combobox", { name: "Award mode" }).selectOption("any");
  await page.getByRole("combobox", { name: "Edit symbol" }).selectOption("A");
  await field(page, "Award 1 (× stake)").fill("invalid");
  await expect(button(page, "Apply draft")).toBeDisabled();
  await expect(button(page, "Generate")).toBeDisabled();
  await model(page).selectOption("Fixed payouts");
  await expect(
    page.getByRole("spinbutton", { name: "Candidate budget" }),
  ).toHaveValue("25");
  await model(page).selectOption("Reel strips");
  await expect(field(page, "Award 1 (× stake)")).toHaveValue("invalid");
  await expectSaved(page);
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(model(page)).toHaveValue("Reel strips");
  await expect(field(page, "Award 1 (× stake)")).toHaveValue("invalid");
  await expect(page.getByRole("combobox", { name: "Award mode" })).toHaveValue(
    "any",
  );
  await expect(region(page, "Reel 1")).toContainText("Window 0 → 2");
  await expect(baseline).toContainText("168.75%");
  await field(page, "Award 1 (× stake)").fill("1");
  for (const tier of [3, 2]) await button(page, `Remove tier ${tier}`).click();
  await page.getByRole("combobox", { name: "Edit symbol" }).selectOption("B");
  for (const tier of [3, 2, 1])
    await button(page, `Remove tier ${tier}`).click();
  await field(page, "Target RTP (%)").fill("100");
  await field(page, "Target hit rate (%)").fill("100");
  await field(page, "Draw budget").fill("40");
  await expect(button(page, "Apply draft")).toBeDisabled();
  await button(page, "Reconcile payout keys").click();
  await apply(page);
  const reelRun = await generate(page, 3);

  for (const [active, other, versions] of [
    [reelRun, fixed, [3, 1]],
    [symbols, reelRun, [2, 3]],
  ] as const) {
    await history(page).selectOption(active);
    await button(page, "Compare").click();
    const response = reelResponse(page, "compare");
    await page
      .getByRole("combobox", { name: "Baseline run" })
      .selectOption(other);
    const compared = await response;
    expect(compared.ok()).toBe(true);
    const { active: a, baseline: b } = compared.request().postDataJSON() as {
      active: unknown;
      baseline: unknown;
    };
    for (const [index, side] of [a, b].entries()) {
      expect(side).toMatchObject({ apiVersion: versions[index] });
      if (versions[index] !== 3)
        expect(side).not.toHaveProperty("runFingerprint");
    }
    await expect(
      page.getByRole("table", { name: "Exact return alignment" }),
    ).toBeVisible();
    await noOverflow(page);
  }
  await button(page, "Help").click();
  await expect(
    page.getByRole("heading", { name: "Reel strips" }),
  ).toBeVisible();
  await button(page, "Close").click();
});

test("recovers a shortfall, saves a verified edited replay, and copies the public run", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const url = await create(page, "Reel replay and privacy", info);
  await model(page).selectOption("Reel strips");
  await generate(page, 1);
  await expect(
    page.getByText("1 of 4 places unfilled after 8 draws."),
  ).toBeVisible();
  await button(page, "Review fixed-budget recovery").click();
  await expect(field(page, "Draw budget")).toHaveValue("8");
  await field(page, "Start seed").fill("17");
  await apply(page);
  const recovered = await generate(page, 2);
  const originalOrder = ["Seed 17", "Seed 19", "Seed 18", "Seed 20"];
  const editedOrder = ["Seed 17", "Seed 19", "Seed 21", "Seed 20"];
  await button(page, "Buckets").click();
  const pool = region(page, "Current retained order");
  await expect(pool.getByRole("button")).toHaveText(originalOrder);
  await pool.getByRole("button", { name: "Seed 18" }).press("Enter");
  const detail = region(page, "Seed detail");
  await expect(
    detail.getByRole("heading", { name: "Seed 18 detail" }),
  ).toBeFocused();
  await expect(region(page, "Submitted reel 2")).toContainText(
    "Window 5 → 0 → 1",
  );
  await expect(detail).toContainText(
    "Path 1 from the right · 4 Cherry · Tier 4 · Award 600/100",
  );
  await expect(detail.getByLabel("Equal-return replacement seed")).toHaveValue(
    "21",
  );
  const swapping = reelResponse(page, "swaps");
  await button(page, "Swap seed").click();
  const { runFingerprint } = (await swapping).request().postDataJSON() as {
    runFingerprint: string;
  };
  await expect(pool.getByRole("button")).toHaveText(editedOrder);
  await button(page, "Playback").click();
  const original = region(page, "Original retained order");
  await expect(original.getByRole("button")).toHaveText(originalOrder);
  await page.getByRole("slider", { name: "Candidate draw" }).press("Home");
  await expect(
    page.getByRole("slider", { name: "Candidate draw" }),
  ).toHaveValue("0");

  await button(page, "Checks").click();
  await expect(page.getByText("5 of 5 checks passed.")).toBeVisible();
  const exporting = reelResponse(page, "export");
  const downloading = page.waitForEvent("download");
  await button(page, "Export pool JSON").click();
  const swaps = [{ retainedSeed: 18, replacementSeed: 21 }];
  expect((await exporting).request().postDataJSON() as unknown).toMatchObject({
    runFingerprint,
    swaps,
  });
  const raw = await readFile(await (await downloading).path());
  const bundle = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  expect(bundle).toMatchObject({ bundleVersion: 3, swaps });
  expect(bundle.fingerprint).not.toBe(runFingerprint);
  await button(page, "Open replay").click();
  const file = page.getByLabel("Emotiona JSON file");
  await file.setInputFiles({
    name: "tampered.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ ...bundle, fingerprint: "0".repeat(64) }),
    ),
  });
  await expect(page.getByRole("alert")).toContainText(
    "stored evidence matches regeneration",
  );
  await page.keyboard.press("Escape");
  await expect(history(page)).toHaveValue(recovered);
  await button(page, "Open replay").click();
  const replaying = reelResponse(page, "replay");
  await file.setInputFiles({
    name: "edited-reel.json",
    mimeType: "application/json",
    buffer: raw,
  });
  expect((await replaying).request().postData()).toBe(raw.toString("utf8"));
  await button(page, "Add replay").click();
  await expect(entry(page, "^Run 3 · Reel strips · Edited")).toBeAttached();
  const replay = await history(page).inputValue();
  await expectSaved(page);
  await page.reload();
  await expect(history(page)).toHaveValue(replay);
  await button(page, "Buckets").click();
  await expect(pool.getByRole("button")).toHaveText(editedOrder);

  const visitor = await browser.newContext({ baseURL: new URL(url).origin });
  try {
    const reader = await visitor.newPage();
    await signIn(reader, account(info, "reader"));
    await reader.goto(url);
    await expect(reader.getByRole("alert")).toContainText(
      /unavailable|could not|not found/iu,
    );
    await openSettings(page);
    await settings(page)
      .getByRole("button", { name: "Make public", exact: true })
      .click();
    await button(page, "Make public").click();
    await expect(
      settings(page).getByText("Public", { exact: true }),
    ).toBeVisible();
    await settings(page).getByRole("button", { name: "Close" }).click();

    await reader.goto(url);
    await expect(reader.getByText(/Public · View only/u)).toBeVisible();
    await history(reader).selectOption(replay);
    await button(reader, "Buckets").click();
    await expect(
      region(reader, "Current retained order").getByRole("button"),
    ).toHaveText(editedOrder);
    await expect(button(reader, "Undo swap")).toHaveCount(0);
    await expect(button(reader, "Edit targets")).toHaveCount(0);
    await expect(button(reader, "Optimize strip order")).toHaveCount(0);

    const copy = await visitor.newPage();
    await copy.goto(url);
    await history(copy).selectOption(replay);
    await button(copy, "Copy run").click();
    await copy
      .getByRole("dialog")
      .getByRole("button", { name: "Copy run" })
      .click();
    await expect(copy).not.toHaveURL(url);
    await expect(entry(copy, "^Run 1 · Reel strips · Edited")).toBeAttached();
    await button(page, "Undo swap").click();
    await expect(pool.getByRole("button")).toHaveText(originalOrder);
    await openSettings(page);
    await settings(page)
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await button(page, "Make private").click();
    await expect(
      settings(page).getByText("Private", { exact: true }),
    ).toBeVisible();
    await reader.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(reader.getByRole("alert")).toContainText(
      /no longer available/iu,
    );
    await copy.reload();
    await button(copy, "Buckets").click();
    await expect(
      region(copy, "Current retained order").getByRole("button"),
    ).toHaveText(editedOrder);
    await noOverflow(copy);
  } finally {
    await visitor.close();
  }
});

test("measures chained arrangements from edited history and replays the frozen fit", async ({
  page,
}, info) => {
  test.slow();
  await create(page, "Frozen arrangement", info);
  await model(page).selectOption("Reel strips");
  await page.getByRole("combobox", { name: "Award mode" }).selectOption("any");
  await page.getByRole("spinbutton", { name: "Columns" }).fill("3");
  await page.getByRole("spinbutton", { name: "Rows" }).fill("2");
  await button(page, "Resize").click();
  await button(page, "Apply resize").click();
  for (const column of [1, 2, 3]) {
    const strip = await selectReel(page, column);
    await strip.getByRole("button", { name: /^Stop 5,/u }).click();
    await button(page, "Delete").click();
    await button(page, "Delete").click();
  }
  for (const tier of [3, 2]) await button(page, `Remove tier ${tier}`).click();
  await field(page, "Award 1 (× stake)").fill("1");
  await page.getByRole("combobox", { name: "Edit symbol" }).selectOption("B");
  for (const tier of [3, 2, 1])
    await button(page, `Remove tier ${tier}`).click();
  await field(page, "Target hit rate (%)").fill("100");
  await field(page, "Draw budget").fill("30");
  await button(page, "Reconcile payout keys").click();
  await apply(page);
  const source = await generate(page, 1);
  await button(page, "Buckets").click();
  await region(page, "Current retained order")
    .getByRole("button")
    .first()
    .click();
  await button(page, "Swap seed").click();
  await expect(page.getByText("Seed swapped.", { exact: true })).toBeVisible();

  await button(page, "Optimize strip order").click();
  const search = button(page, "Search arrangement");
  await expect(search).toBeDisabled();
  await page.getByRole("checkbox", { name: "Use original inputs" }).check();
  let sourceRunId = source;
  let originalBasis: ReelRunSpec["fitBasis"];
  for (const [index, ratio] of ["64/11", "16/3"].entries()) {
    if (index) await button(page, "Optimize strip order").click();
    const searching = reelResponse(page, "search");
    await search.press("Enter");
    const { spec, swaps } = (await searching).request().postDataJSON() as {
      spec: ReelRunSpec;
      swaps: unknown;
    };
    expect(swaps).toEqual([]);
    expect(spec.model.strips).toHaveLength(3);
    const ordinary = region(page, "Ordinary forecast evidence");
    await expect(ordinary).toContainText(ratio);
    await expect(ordinary).toContainText("Selected swap");
    const measuring = reelResponse(page, "runs");
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/games") &&
        (response.request().postData() ?? "").includes('"origin":"variant"'),
    );
    await button(page, "Generate variant").click();
    const measurement = (await measuring)
      .request()
      .postDataJSON() as ReelRunSpec;
    expect(measurement).not.toHaveProperty("plan");
    const receipt = await saved;
    expect(receipt.ok()).toBe(true);
    const { operation } = receipt.request().postDataJSON() as {
      operation: AppendRun;
    };
    expect(operation).toMatchObject({
      origin: "variant",
      sourceRunId,
      spec: measurement,
    });
    await expect(entry(page, `^Run ${index + 2} · Reel strips`)).toBeAttached();
    await expect(history(page).locator("option:checked")).not.toContainText(
      "Edited",
    );
    const id = await history(page).inputValue();
    expect(operation.runId).toBe(id);
    sourceRunId = id;
    if (index === 0) originalBasis = measurement.fitBasis;
    expect(measurement.fitBasis).toEqual(originalBasis);
    expect(measurement.fitBasis?.strips).toEqual(
      Array.from({ length: 3 }, () => [0, 0, 1, 1]),
    );
  }
  await expect(entry(page, "^Run 1 · Reel strips · Edited")).toBeAttached();
  await button(page, "Compare").click();
  await expect(
    page.getByRole("table", { name: "Exact return alignment" }),
  ).toBeVisible();
  await expect(region(page, "Reel changes")).toContainText("reordered");
  await button(page, "Checks").click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export .* JSON$/u }).click();
  await button(page, "Open replay").click();
  await page
    .getByLabel("Emotiona JSON file")
    .setInputFiles(await (await downloading).path());
  await button(page, "Add replay").click();
  await expect(entry(page, "^Run 4 · Reel strips")).toBeAttached();
  await expectSaved(page);
  await page.reload();
  await expect(history(page).locator("option:checked")).toHaveText(
    /Run 4 · Reel strips/u,
  );
  await expect(button(page, "Playback")).toBeVisible();
  await noOverflow(page);
});
