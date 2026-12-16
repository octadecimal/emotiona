import { expect, test } from "@playwright/test";
import type { Locator, Page, Request, TestInfo } from "@playwright/test";
import type { SymbolRunSpec } from "../src/symbols/types";

test.use({
  baseURL: `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`,
  storageState: { cookies: [], origins: [] },
});

const model = (page: Page) =>
  page.getByRole("combobox", { name: "Generation model" });
const runs = (page: Page) =>
  page.getByRole("combobox", { name: "Run", exact: true });
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const number = (page: Page, name: string) =>
  page.getByRole("spinbutton", { name, exact: true });
const settings = (page: Page) =>
  page.getByRole("dialog", { name: "Game settings", exact: true });
async function expectSaved(page: Page) {
  await page.getByRole("button", { name: /^Game settings/u }).click();
  await expect(
    settings(page).getByText("Saved", { exact: true }),
  ).toBeVisible();
  await settings(page).getByRole("button", { name: "Close" }).click();
}
const editor = (page: Page) =>
  page.getByRole("dialog", { name: "Configure symbols", exact: true });

function account(info: TestInfo, role: "saved" | "reader") {
  return `mixed-${role}-${info.project.name === "desktop" ? "desktop" : "phone"}`;
}

async function signIn(page: Page, username: string) {
  await page.goto("/studio/0");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await button(page, "Sign in").click();
  await expect(
    page.getByRole("heading", { name: /Welcome (back|to Emotiona Studio)/u }),
  ).toBeVisible();
}

async function create(page: Page, title: string) {
  await page
    .getByRole("button", { name: /Create your game|^New game$/iu })
    .click();
  await page.getByRole("textbox", { name: "Game name" }).fill(title);
  await button(page, "Create game").click();
  await expect(page).toHaveURL(/\/games\/[a-f0-9-]{36}$/u);
  return page.url();
}

async function openListed(
  page: Page,
  title: string,
  url: string,
  publicOwner?: string,
) {
  await button(page, "Open game").click();
  const browser = page.getByRole("dialog", { name: "Open game" });
  if (publicOwner)
    await browser.getByRole("button", { name: "Public games" }).click();
  await browser.getByRole("searchbox").fill(title);
  const shortId = new URL(url).pathname.split("/").at(-1)?.slice(0, 8);
  await browser
    .getByRole("button")
    .filter({ has: page.getByText(title, { exact: true }) })
    .filter({ hasText: shortId ?? "" })
    .click();
  await expect(page).toHaveURL(url);
}

async function enter(page: Page, field: string, value: string) {
  const input = number(page, field);
  await input.fill(value);
  await input.blur();
}

async function generate(page: Page, ordinal: number) {
  await expect(button(page, "Generate")).toBeEnabled();
  await button(page, "Generate").click();
  const choice = runs(page).getByRole("option", {
    name: new RegExp(`^Run ${ordinal} ·`, "u"),
  });
  await expect(choice).toBeAttached();
  await expectSaved(page);
  return runs(page).inputValue();
}

function operation(request: Request) {
  if (request.method() !== "POST" || !request.url().endsWith("/api/games"))
    return;
  return (
    request.postDataJSON() as { operation: { type: string; runId?: string } }
  ).operation;
}

test("resumes independent drafts and an unfinished symbol editor from another sign-in", async ({
  page,
  browser,
}, info) => {
  const owner = account(info, "saved");
  await signIn(page, owner);
  const title = "Dormant symbol rules";
  const url = await create(page, title);
  await enter(page, "Starting seed", "");
  await model(page).selectOption("Symbols");
  await enter(page, "Candidate budget", "200");
  await enter(page, "Retained pool size", "10");
  await button(page, "Configure symbols").click();
  const mode = editor(page).getByRole("combobox", { name: "Payout mode" });
  await mode.selectOption("any-pays");
  const award = editor(page).getByRole("textbox", { name: /Tier 1 award/u });
  const editorDraft = page.waitForResponse(
    (response) =>
      operation(response.request())?.type === "saveDraft" &&
      (response.request().postData() ?? "").includes("2.125"),
  );
  await award.fill("2.125");
  await award.blur();
  expect((await editorDraft).ok()).toBe(true);

  const another = await browser.newContext({ baseURL: new URL(url).origin });
  try {
    const second = await another.newPage();
    await signIn(second, owner);
    await openListed(second, title, url);
    const restored = editor(second);
    await expect(
      restored.getByRole("combobox", { name: "Payout mode" }),
    ).toHaveValue("any-pays");
    await expect(
      restored.getByRole("textbox", { name: /Tier 1 award/u }),
    ).toHaveValue("2.125");
    await restored
      .getByRole("combobox", { name: "Payout mode" })
      .selectOption("lines");
    await expect(
      restored.getByRole("textbox", { name: /Tier 1 award/u }),
    ).toHaveValue("20");
    await restored
      .getByRole("combobox", { name: "Payout mode" })
      .selectOption("any-pays");
    await expect(
      restored.getByRole("textbox", { name: /Tier 1 award/u }),
    ).toHaveValue("2.125");
    await restored.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(second.getByText(/Lines · 5×3/u)).toBeVisible();
    await expect(number(second, "Candidate budget")).toHaveValue("200");
    await model(second).selectOption("Fixed payouts");
    await expect(number(second, "Starting seed")).toHaveValue("");
    await expectSaved(second);
    await second.reload();
    await expect(model(second)).toHaveValue("Fixed payouts");
    await expect(button(second, "Generate")).toBeDisabled();
  } finally {
    await another.close();
  }
});

test("restores a mixed history and preserves symbol swaps, variants, copies and privacy", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const owner = account(info, "saved");
  await signIn(page, owner);
  const title = "Mixed saved history";
  const url = await create(page, title);
  await enter(page, "Candidate budget", "18");
  const fixed = await generate(page, 1);
  await button(page, "Edit targets").click();
  await model(page).selectOption("Symbols");
  await enter(page, "Candidate budget", "200");
  await enter(page, "Retained pool size", "10");
  const symbol = await generate(page, 2);

  const searchResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/v2/search"),
  );
  await button(page, "Start experiment").click();
  const search = await searchResponse;
  expect(search.ok()).toBe(true);
  const { selected } = (await search.json()) as { selected: { index: number } };
  await page
    .getByRole("combobox", { name: "Select step" })
    .selectOption(String(selected.index));
  const generated = page.waitForResponse((response) =>
    response.url().endsWith("/api/v2/runs"),
  );
  await button(page, "Generate separate variant").click();
  const variantSpec = (await generated)
    .request()
    .postDataJSON() as SymbolRunSpec;
  expect(variantSpec.fitBasis).toBeDefined();
  await expect(runs(page).getByRole("option")).toHaveCount(3);
  await expectSaved(page);
  const variant = await runs(page).inputValue();

  const hydrated: string[] = [];
  const record = (request: Request) => {
    const read = operation(request);
    if (read?.type === "run" && read.runId) hydrated.push(read.runId);
  };
  page.on("request", record);
  await page.reload();
  await expect(runs(page)).toHaveValue(variant);
  await expect(button(page, "Resume")).toBeVisible();
  expect(hydrated).toEqual([variant]);
  await button(page, "Compare").click();
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline).toHaveValue(symbol);
  await expect(page.getByRole("group", { name: "Key results" })).toBeVisible();
  expect(hydrated).toEqual([variant, symbol]);
  const mixedComparison = page.waitForResponse((response) =>
    response.url().endsWith("/api/v2/compare"),
  );
  await baseline.selectOption(fixed);
  const reply = await mixedComparison;
  expect(reply.ok()).toBe(true);
  expect(reply.request().postDataJSON() as unknown).toMatchObject({
    active: { spec: variantSpec, apiVersion: 2, swaps: [] },
    baseline: { apiVersion: 1 },
  });
  expect(hydrated).toEqual([variant, symbol, fixed]);
  page.off("request", record);

  await runs(page).selectOption(symbol);
  await button(page, "Buckets").click();
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  await lookup.fill("48,308");
  await lookup.press("Enter");
  await button(page, "Select retained seed 48,308").click();
  await button(page, "Select discarded seed 48,345").click();
  await button(page, "Swap seeds").click();
  await expect(runs(page).locator("option:checked")).toContainText("Edited");
  await expectSaved(page);
  await page.reload();
  await expect(runs(page)).toHaveValue(symbol);
  await expect(runs(page).locator("option:checked")).toContainText("Edited");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await button(page, "Playback").click();
  const draw = page.getByRole("textbox", { name: "Go to draw" });
  await draw.fill("55");
  await draw.press("Enter");
  const cursor = page.getByRole("slider", { name: "Candidate draw" });
  await expect(cursor).toHaveValue("55");
  await expectSaved(page);
  const writes: string[] = [];
  const reads = new Set(["detail", "open", "list", "runs", "run", "position"]);
  const recordWrites = (request: Request) => {
    const change = operation(request);
    if (change && !reads.has(change.type)) writes.push(change.type);
  };
  page.on("request", recordWrites);
  const tour = button(page, "Guided tour");
  await tour.click();
  await page.getByRole("menuitem", { name: "Take the full tour" }).click();
  const card = page.locator(".tour-card");
  await expect(
    card.getByRole("heading", { name: "Design how a slot pays" }),
  ).toBeVisible();
  await button(card, "What are we making?").press("Enter");
  await expect(
    card.getByRole("heading", { name: "Make a pool of results" }),
  ).toBeVisible();
  await button(card, "See the workflow").press("Enter");
  await expect(
    card.getByRole("heading", { name: "Plan, draw, and check" }),
  ).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(
    page.getByRole("button", { name: /^Game settings/u }),
  ).toHaveCount(0);
  await button(card, "Skip tour").press("Enter");
  await expect(tour).toBeFocused();
  await expect(page).toHaveURL(url);
  await expect(runs(page)).toHaveValue(symbol);
  await expect(runs(page).getByRole("option")).toHaveCount(3);
  await expect(runs(page).locator("option:checked")).toContainText(
    "Symbols · Edited",
  );
  await expect(button(page, "Playback")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText(/Pre-swap playback/)).toBeVisible();
  await expect(cursor).toHaveValue("55");
  await expect(button(page, "Resume")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Game settings/u }),
  ).toBeVisible();
  expect(writes).toEqual([]);
  page.off("request", recordWrites);

  const visitor = await browser.newContext({ baseURL: new URL(url).origin });
  try {
    const reader = await visitor.newPage();
    await signIn(reader, account(info, "reader"));
    await openListed(reader, title, url, owner);
    await runs(reader).selectOption(symbol);
    await button(reader, "Buckets").click();
    await expect(
      reader.getByText("Swap history (1)", { exact: true }),
    ).toBeVisible();
    await expect(button(reader, "Undo last swap")).toHaveCount(0);
    await reader.emulateMedia({ reducedMotion: "reduce" });
    const readerTour = button(reader, "Guided tour");
    await readerTour.click();
    await reader.getByRole("menuitem", { name: "Take the full tour" }).click();
    await expect(
      reader
        .locator(".tour-card")
        .getByRole("heading", { name: "Design how a slot pays" }),
    ).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(readerTour).toBeFocused();
    await expect(reader).toHaveURL(url);
    await expect(runs(reader)).toHaveValue(symbol);
    await expect(button(reader, "Buckets")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(button(reader, "Undo last swap")).toHaveCount(0);
    await expect(
      reader.getByRole("button", { name: /^Game settings/u }),
    ).toHaveCount(0);
    const copy = await visitor.newPage();
    await copy.goto(url);
    await runs(copy).selectOption(symbol);
    await button(copy, "Copy run").click();
    await copy
      .getByRole("dialog")
      .getByRole("button", { name: "Copy run" })
      .click();
    await expect(copy).not.toHaveURL(url);
    await expect(runs(copy).getByRole("option")).toHaveText(
      /Run 1 · Symbols · Edited/u,
    );

    await button(page, "Buckets").click();
    await button(page, "Undo last swap").click();
    await expectSaved(page);
    await expect(runs(page).locator("option:checked")).not.toContainText(
      "Edited",
    );
    await page.getByRole("button", { name: /^Game settings/u }).click();
    await settings(page).getByRole("button", { name: "Make private" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Make private" })
      .click();
    await expect(
      settings(page).getByText("Private", { exact: true }),
    ).toBeVisible();
    await reader.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(reader.getByRole("alert")).toContainText(
      /no longer available/iu,
    );
    await copy.reload();
    await expect(runs(copy).getByRole("option")).toHaveText(
      /Run 1 · Symbols · Edited/u,
    );
  } finally {
    await visitor.close();
  }
});
