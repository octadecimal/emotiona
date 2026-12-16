import { expect, test } from "@playwright/test";
import type { Page, Request, TestInfo } from "@playwright/test";
import type { CrossModelResult } from "../src/symbols/compare/cross-model-service";
import { openWorkspaceAction } from "./workspace-header-actions";

test.use({
  baseURL: `http://127.0.0.1:${process.env.EMOTIONA_E2E_API_PORT ?? "44178"}`,
  storageState: { cookies: [], origins: [] },
});

const welcome = (page: Page) =>
  page.getByRole("heading", { name: "Welcome to Emotiona Studio" });
const seed = (page: Page) =>
  page.getByRole("spinbutton", { name: "Starting seed" });
const runPicker = (page: Page) =>
  page.getByRole("combobox", { name: "Run", exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const expectNoRecentGames = (page: Page) =>
  expect(page.getByRole("region", { name: "Recent games" })).toHaveCount(0);
const gamePath = /\/games\/[a-f0-9-]{36}$/u;
const session = "__Host-emotiona_session";

function user(testInfo: TestInfo, role: "saved" | "reader" | "temporary") {
  return `${role}-${testInfo.project.name === "desktop" ? "desktop" : "phone"}`;
}

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function signInAtWelcome(page: Page, username: string) {
  await page.goto("/studio/0");
  await signIn(page, username);
  await expect(welcome(page)).toBeVisible();
}

async function createGame(page: Page, title: string, visibility = "Public") {
  const create = page.getByRole("button", { name: "Create your game" });
  if (await create.isVisible()) await create.click();
  else await openWorkspaceAction(page, "New game");
  await dialog(page).getByRole("textbox", { name: "Game name" }).fill(title);
  await expect(
    dialog(page).getByRole("radio", { name: "Public" }),
  ).toBeChecked();
  await dialog(page)
    .getByRole("radio", { name: visibility, exact: true })
    .check();
  await dialog(page).getByRole("button", { name: "Create game" }).click();
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(gamePath);
  return page.url();
}

async function editSeed(page: Page, value: string) {
  await seed(page).fill(value);
  await seed(page).blur();
}

async function generate(page: Page, ordinal: number) {
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled();
  await generate.click();
  const generatedRun = runPicker(page).getByRole("option", {
    name: new RegExp(`^Run ${ordinal} ·`, "u"),
  });
  await expect(generatedRun).toBeAttached();
  await expect(runPicker(page)).toHaveValue(
    (await generatedRun.getAttribute("value")) ?? "unselected",
  );
  await requireSaved(page);
  return runPicker(page).inputValue();
}

function gameOperation(request: Request): string | undefined {
  if (!request.url().endsWith("/api/games") || request.method() !== "POST")
    return;
  const payload = request.postDataJSON() as { operation: { type: string } };
  return payload.operation.type;
}

const settingsTrigger = (page: Page) =>
  page.getByRole("button", { name: /^Game settings/u });
const settings = (page: Page) =>
  page.getByRole("dialog", { name: /^Game settings/u });

async function expectWarningInTrigger(page: Page, warning: string) {
  const trigger = settingsTrigger(page);
  await expect(trigger).toHaveAccessibleName(new RegExp(warning, "u"));
  const label = trigger.getByText(warning, { exact: true });
  async function checkBounds() {
    await expect(label).toBeInViewport({ ratio: 1 });
    expect(
      await label.evaluate((element) => {
        const button = element.closest("button");
        const tools = button
          ?.closest("header")
          ?.querySelector(".workspace-header-tools");
        if (!button || !tools) return false;
        const labelBounds = element.getBoundingClientRect();
        const buttonBounds = button.getBoundingClientRect();
        const toolsBounds = tools.getBoundingClientRect();
        return (
          element.scrollWidth <= element.clientWidth &&
          button.scrollWidth <= button.clientWidth &&
          labelBounds.right <= buttonBounds.right &&
          labelBounds.bottom <= buttonBounds.bottom &&
          buttonBounds.right <= toolsBounds.left
        );
      }),
    ).toBe(true);
  }
  await checkBounds();
  const viewport = page.viewportSize();
  if (viewport?.width === 320) {
    await page.setViewportSize({ ...viewport, width: 305 });
    try {
      await checkBounds();
      expect((await trigger.boundingBox())?.height).toBe(44);
    } finally {
      await page.setViewportSize(viewport);
    }
  }
}

async function requireSaved(page: Page, text = "Saved") {
  await settingsTrigger(page).click();
  await expect(settings(page).getByText(text, { exact: true })).toBeVisible();
  await settings(page).getByRole("button", { name: "Close" }).click();
}

async function exploreFromHelp(page: Page) {
  const explore = page.getByRole("button", { name: /Explore Solar Ridge/u });
  await expect(explore).toHaveCount(0);
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await expect(explore).toBeVisible();
  await explore.click();
  const example = page.getByRole("heading", {
    name: "Solar Ridge",
    exact: true,
  });
  await expect(example).toBeFocused();
  await expect(settingsTrigger(page)).toHaveCount(0);
}

function latch() {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

test("keeps a dropped save recoverable after closing settings and returns focus", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  const name = "A very long ridge name for the narrowest Studio header";
  await createGame(page, name, "Private");
  const trigger = settingsTrigger(page);
  const tools = page.locator(".workspace-header-tools");
  await expect(trigger).toHaveAccessibleName(new RegExp(name, "u"));
  const healthyTools = await tools.boundingBox();
  await expect(page.getByText("Saved", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("complementary", { name: "Game saving and sharing" }),
  ).toHaveCount(0);

  const receiptGate = latch();
  const sent = latch();
  const attempts: string[] = [];
  let acknowledgedRevision: number | undefined;
  await page.route("**/api/games", async (route) => {
    if (gameOperation(route.request()) !== "saveDraft") return route.continue();
    attempts.push(route.request().postData() ?? "");
    if (attempts.length === 1) {
      const receipt = await route.fetch();
      expect(receipt.ok()).toBe(true);
      const acknowledged = (await receipt.json()) as {
        contentRevision: number;
      };
      const submitted = route.request().postDataJSON() as {
        operation: { expectedContentRevision: number };
      };
      acknowledgedRevision = submitted.operation.expectedContentRevision + 1;
      expect(acknowledged.contentRevision).toBe(acknowledgedRevision);
      sent.release();
      await receiptGate.pending;
      await route.abort();
    } else await route.continue();
  });
  try {
    await editSeed(page, "813");
    await sent.pending;
    await trigger.click();
    await expect(settings(page)).toContainText("Saving…");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(settings(page)).toHaveCount(0);
  } finally {
    receiptGate.release();
  }

  await expectWarningInTrigger(page, "Not saved");
  expect((await tools.boundingBox())?.x).toBe(healthyTools?.x);
  await trigger.click();
  await expect(settings(page).getByRole("alert")).toBeFocused();
  await settings(page).getByRole("button", { name: "Retry save" }).click();
  await expect(
    settings(page).getByText("Saved", { exact: true }),
  ).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  const reopened = page.waitForResponse(
    (response) => gameOperation(response.request()) === "open",
  );
  await page.reload();
  await expect(seed(page)).toHaveValue("813");
  expect((await (await reopened).json()) as unknown).toMatchObject({
    contentRevision: acknowledgedRevision,
  });

  if (testInfo.project.name === "narrow-phone") {
    await page.setViewportSize({ width: 305, height: 640 });
  }
  await trigger.press("Enter");
  const makePublic = settings(page).getByRole("button", {
    name: "Make public",
  });
  await makePublic.click();
  const confirmation = page.getByRole("dialog", { name: "Make game public?" });
  await expect(
    confirmation.getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(makePublic).toBeFocused();
  await expect(
    settings(page).getByText("Private", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  if (testInfo.project.name === "narrow-phone") {
    const header = page.getByRole("banner");
    await expect(
      header.getByRole("navigation", { name: "Run views" }),
    ).toBeVisible();
    const hint = trigger.locator(".game-settings-hint");
    await expect(hint).toBeVisible();
    await expect(hint).toBeInViewport({ ratio: 1 });
    const headerBounds = await header.boundingBox();
    const hintBounds = await hint.boundingBox();
    const triggerBounds = await trigger.boundingBox();
    if (!headerBounds || !hintBounds || !triggerBounds) {
      throw new Error("Expected a visible header, settings trigger and hint");
    }
    expect(hintBounds.y).toBeGreaterThanOrEqual(
      headerBounds.y + headerBounds.height,
    );
    expect(hintBounds.x).toBeGreaterThanOrEqual(triggerBounds.x);
  }
});

test("keeps failed draft and audience writes separately recoverable", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  await createGame(page, "Two pending saves");
  const attempts = new Map<string, string[]>();
  await page.route("**/api/games", async (route) => {
    const type = gameOperation(route.request());
    if (type !== "saveDraft" && type !== "setVisibility")
      return route.continue();
    const bodies = attempts.get(type) ?? [];
    bodies.push(route.request().postData() ?? "");
    attempts.set(type, bodies);
    if (bodies.length > 1) return route.continue();
    await route.fulfill({
      status: 500,
      json: {
        error: {
          code: "internal_error",
          message:
            type === "saveDraft"
              ? "Draft write interrupted."
              : "Audience receipt unavailable.",
          path: null,
        },
      },
    });
  });

  await editSeed(page, "714");
  await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
  await settingsTrigger(page).click();
  await settings(page).getByRole("button", { name: "Make private" }).click();
  await dialog(page).getByRole("button", { name: "Make private" }).click();
  const alert = settings(page).getByRole("alert");
  await expect(alert).toContainText("Draft write interrupted.");
  await expect(alert).toContainText("Audience receipt unavailable.");
  await expect(
    settings(page).getByText("Public", { exact: true }),
  ).toBeVisible();
  await expect(
    settings(page).getByText("Change to private unconfirmed", { exact: true }),
  ).toBeVisible();
  await settings(page).getByRole("button", { name: "Retry save" }).click();
  await expect(alert).toHaveCount(0);
  await expect(
    settings(page).getByText("Saved", { exact: true }),
  ).toBeVisible();
  await expect(
    settings(page).getByText("Private", { exact: true }),
  ).toBeVisible();
  for (const type of ["saveDraft", "setVisibility"]) {
    const bodies = attempts.get(type);
    expect(bodies).toHaveLength(2);
    expect(bodies?.[1]).toBe(bodies?.[0]);
  }
  await page.reload();
  await expect(seed(page)).toHaveValue("714");
});

test("returns from blocked sign-out on account and example pages to recover changes", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  const url = await createGame(page, "Hidden pending work", "Private");
  let failDraft = true;
  await page.route("**/api/games", async (route) => {
    if (!failDraft || gameOperation(route.request()) !== "saveDraft")
      return route.continue();
    await route.fulfill({
      status: 500,
      json: {
        error: {
          code: "internal_error",
          message: "Draft write interrupted.",
          path: null,
        },
      },
    });
  });
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "Couldn’t sign out." });
  const returnToGame = page.getByRole("button", {
    name: "Return to game",
    exact: true,
  });
  const account = page.getByRole("heading", {
    name: "Your account",
    exact: true,
  });
  const example = page.getByRole("heading", {
    name: "Solar Ridge",
    exact: true,
  });

  for (const [surface, value] of [
    ["account", "432"],
    ["example", "433"],
    ["account above example", "434"],
  ] as const) {
    failDraft = true;
    await editSeed(page, value);
    await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
    if (surface !== "account") await exploreFromHelp(page);
    if (surface !== "example") {
      await openWorkspaceAction(page, "Your account");
      await expect(account).toBeVisible();
    }
    await expect(settingsTrigger(page)).toHaveCount(0);
    await expect(alert).toHaveCount(0);
    await openWorkspaceAction(page, "Sign out");
    await expect(alert).toBeFocused();
    await expect(settingsTrigger(page)).toHaveCount(0);
    if (surface === "account above example") {
      await expect(account).toBeVisible();
      await page
        .getByRole("button", { name: "Return to example", exact: true })
        .click();
      await expect(example).toBeVisible();
      await expect(alert).toBeVisible();
    }
    await returnToGame.click();
    await expect(alert).toHaveCount(0);
    await expect(page).toHaveURL(url);
    await expect(seed(page)).toHaveValue(value);
    await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
    failDraft = false;
    await settingsTrigger(page).click();
    await settings(page).getByRole("button", { name: "Retry save" }).click();
    await expect(
      settings(page).getByText("Saved", { exact: true }),
    ).toBeVisible();
    await settings(page).getByRole("button", { name: "Close" }).click();
  }
  await page.reload();
  await expect(seed(page)).toHaveValue("434");
});

test("restores a private draft through Open game and a second sign-in", async ({
  page,
  browser,
}, testInfo) => {
  const owner = user(testInfo, "saved");
  await signInAtWelcome(page, owner);
  const gameUrl = await createGame(page, "Draft-only ridge", "Private");
  await editSeed(page, "19317");
  await requireSaved(page);
  await page.reload();
  await expect(seed(page)).toHaveValue("19317");

  await page.getByRole("button", { name: "Configure payouts" }).click();
  const editor = page.getByRole("dialog", {
    name: "Configure payouts",
    exact: true,
  });
  const odds = editor.getByRole("textbox", {
    name: "100×+ draw odds",
    exact: true,
  });
  const initialOdds = await odds.inputValue();
  const editReceipt = page.waitForResponse(
    (response) =>
      gameOperation(response.request()) === "saveDraft" &&
      (response.request().postData() ?? "").includes('"0.031"'),
  );
  await odds.press("Alt+ArrowDown");
  const slider = editor.getByRole("slider", { name: "100×+ draw odds" });
  await expect(slider).toBeFocused();
  await slider.press("ArrowRight");
  await slider.press("Escape");
  expect((await editReceipt).ok()).toBe(true);
  await page.reload();
  await expect(dialog(page)).toHaveCount(0);
  await expect(seed(page)).toHaveValue("19317");
  await page.getByRole("button", { name: "Resume payout edits" }).click();
  await expect(odds).toHaveValue("0.031");
  await dialog(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page.getByRole("button", { name: "Configure payouts" }).click();
  await expect(odds).toHaveValue(initialOdds);
  await dialog(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  const budget = page.getByRole("spinbutton", {
    name: "Candidate budget",
    exact: true,
  });
  await budget.fill("");
  await budget.blur();
  await requireSaved(page);
  await page.reload();
  await expect(budget).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Generate", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await editSeed(page, "19317");
  await requireSaved(page);

  await page.getByRole("button", { name: "Emotiona Studio home" }).click();
  await expectNoRecentGames(page);
  await page.getByRole("button", { name: "Open game", exact: true }).click();
  await dialog(page).getByRole("searchbox").fill("Draft-only ridge");
  await dialog(page)
    .getByRole("button", { name: /Draft-only ridge/iu })
    .click();
  await expect(page).toHaveURL(gameUrl);
  await expect(seed(page)).toHaveValue("19317");
  await page.close();

  const second = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const other = await second.newPage();
    await signInAtWelcome(other, owner);
    await expectNoRecentGames(other);
    await other.getByRole("button", { name: "Open game", exact: true }).click();
    await dialog(other).getByRole("searchbox").fill("Draft-only ridge");
    await dialog(other)
      .getByRole("button", { name: /Draft-only ridge/iu })
      .click();
    await expect(other).toHaveURL(gameUrl);
    await expect(seed(other)).toHaveValue("19317");
    await expect(runPicker(other)).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test("restores run order, selection and swaps while exposing only completed public information", async ({
  page,
  browser,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  const title = "Public run history";
  const gameUrl = await createGame(page, title);
  const firstId = await generate(page, 1);
  await page.getByRole("button", { name: "Buckets", exact: true }).click();
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  for (const [id, status] of [
    ["48,293", "retained"],
    ["138,402", "discarded"],
  ] as const) {
    await lookup.fill(id);
    await lookup.press("Enter");
    await page
      .getByRole("button", { name: `Select ${status} seed ${id}`, exact: true })
      .click();
  }
  await page.getByRole("button", { name: "Swap seeds", exact: true }).click();
  await expect(runPicker(page).getByRole("option")).toContainText("Edited");
  await requireSaved(page);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await editSeed(page, "48296");
  const secondId = await generate(page, 2);
  await runPicker(page).selectOption(firstId);
  await requireSaved(page);

  const requested: string[] = [];
  const record = (request: Request) => {
    if (gameOperation(request) === "run") {
      const { operation } = request.postDataJSON() as {
        operation: { runId: string };
      };
      requested.push(operation.runId);
    }
  };
  page.on("request", record);
  await page.reload();
  await expect(runPicker(page)).toHaveValue(firstId);
  await expect(runPicker(page).getByRole("option")).toHaveText([
    "Run 1 · Edited · 500,000 draws",
    "Run 2 · 500,000 draws",
  ]);
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  expect(requested).toEqual([firstId]);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline).toHaveValue("");
  await baseline.selectOption(secondId);
  await expect(page.getByRole("group", { name: "Key results" })).toBeVisible();
  expect(requested).toEqual([firstId, secondId]);
  await page.getByRole("button", { name: "Checks", exact: true }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(baseline).toHaveValue("");
  page.off("request", record);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await editSeed(page, "887766");
  await requireSaved(page);

  const visitor = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const reader = await visitor.newPage();
    const owner = user(testInfo, "saved");
    const shortId = gameUrl.split("/").at(-1)!.slice(0, 8);
    const publicRow = dialog(reader)
      .getByRole("button")
      .filter({ has: reader.getByText(title, { exact: true }) })
      .filter({
        has: reader.getByText(`${owner} · ${shortId}`, { exact: true }),
      });
    const received: string[] = [];
    await reader.route("**/api/games", async (route) => {
      const response = await route.fetch();
      if (response.ok()) received.push(await response.text());
      await route.fulfill({ response });
    });
    await signInAtWelcome(reader, user(testInfo, "reader"));
    await reader
      .getByRole("button", { name: "Open game", exact: true })
      .click();
    await dialog(reader).getByRole("button", { name: "Public games" }).click();
    await dialog(reader).getByRole("searchbox").fill(title);
    await publicRow.click();
    await expect(reader).toHaveURL(gameUrl);
    await expect(reader.getByText(/View only/u)).toBeVisible();
    const readerViewport = reader.viewportSize();
    if (testInfo.project.name === "narrow-phone") {
      await reader.setViewportSize({ width: 320, height: 640 });
    }
    await expect(reader.getByRole("button", { name: "New game" })).toHaveCount(
      0,
    );
    const readerMenu = reader.getByRole("button", { name: "Account menu" });
    await readerMenu.press("Enter");
    await expect(
      reader.getByRole("menuitem", { name: "Your account" }),
    ).toBeVisible();
    await expect(
      reader.getByRole("menuitem", { name: "New game" }),
    ).toHaveCount(0);
    await expect(
      reader.getByRole("menuitem", { name: "Accounts" }),
    ).toHaveCount(0);
    await reader.keyboard.press("Escape");
    await expect(readerMenu).toBeFocused();
    if (readerViewport) await reader.setViewportSize(readerViewport);
    await expect(runPicker(reader)).toHaveValue(secondId);
    await expect(settingsTrigger(reader)).toHaveCount(0);
    const sampleWrites: string[] = [];
    reader.on("request", (request) => {
      const operation = gameOperation(request);
      if (
        operation &&
        !["detail", "run", "runs", "position"].includes(operation)
      ) {
        sampleWrites.push(operation);
      }
    });
    await exploreFromHelp(reader);
    await expect(reader).toHaveURL(gameUrl);
    await editSeed(reader, "913");
    await reader
      .getByRole("button", { name: "Return to game", exact: true })
      .click();
    await expect(reader).toHaveURL(gameUrl);
    await expect(runPicker(reader)).toHaveValue(secondId);
    expect(sampleWrites).toEqual([]);
    await expect(
      reader.getByRole("button", {
        name: /Edit targets|Make private|Start experiment/iu,
      }),
    ).toHaveCount(0);
    await runPicker(reader).selectOption(firstId);
    await reader.getByRole("button", { name: "Buckets", exact: true }).click();
    await expect(
      reader.getByText("Swap history (1)", { exact: true }),
    ).toBeVisible();
    await expect(
      reader.getByRole("button", { name: "Undo last swap" }),
    ).toHaveCount(0);
    await expect(
      reader.getByRole("button", {
        name: /^(Select (retained|discarded) seed|Swap seeds$|Get original fingerprint$)/u,
      }),
    ).toHaveCount(0);
    await expect(
      reader.getByRole("button", { name: /^Replay draw for seed/u }).first(),
    ).toBeVisible();
    await reader.reload();
    await expect(runPicker(reader)).toHaveValue(firstId);
    const payload = received.join("\n");
    expect(received.length).toBeGreaterThan(0);
    expect(payload).not.toMatch(/"drafts"|"working"|887766/u);

    const copy = await visitor.newPage();
    await copy.goto(gameUrl);
    await copy.getByRole("button", { name: "Copy run", exact: true }).click();
    await dialog(copy)
      .getByRole("radio", { name: "Private", exact: true })
      .check();
    await dialog(copy)
      .getByRole("button", { name: "Copy run", exact: true })
      .click();
    await expect(copy).not.toHaveURL(gameUrl);
    const copyUrl = copy.url();
    await expect(copy).toHaveURL(gamePath);
    await expect(
      copy.getByRole("button", { name: "Edit targets", exact: true }),
    ).toBeVisible();
    await expect(runPicker(copy).getByRole("option")).toHaveText(
      /Run 1 · Edited/u,
    );

    let failPrivacy = true;
    await page.route("**/api/games", async (route) => {
      if (!failPrivacy || gameOperation(route.request()) !== "setVisibility")
        return route.continue();
      failPrivacy = false;
      await route.fulfill({
        status: 500,
        json: {
          error: {
            code: "internal_error",
            message: "Visibility temporarily unavailable.",
            path: null,
          },
        },
      });
    });
    await settingsTrigger(page).click();
    await page
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await dialog(page)
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Visibility temporarily unavailable.",
    );
    await expect(
      settings(page).getByText("Change to private unconfirmed", {
        exact: true,
      }),
    ).toBeVisible();
    await settings(page).getByRole("button", { name: "Close" }).click();
    await expectWarningInTrigger(page, "Check sharing");
    await settingsTrigger(page).click();
    await expect(
      settings(page).getByText("Public", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Retry save", exact: true }).click();
    await expect(
      settings(page).getByText("Private", { exact: true }),
    ).toBeVisible();
    await reader.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(reader.getByRole("alert")).toContainText(
      /no longer available/iu,
    );
    await expect(runPicker(reader)).toHaveCount(0);
    await expectNoRecentGames(reader);
    await reader
      .getByRole("button", { name: "Open game", exact: true })
      .click();
    await dialog(reader).getByRole("button", { name: "Public games" }).click();
    const searched = reader.waitForResponse((response) => {
      const request = response.request();
      if (gameOperation(request) !== "list") return false;
      const { operation } = request.postDataJSON() as {
        operation: { scope: string; search?: string };
      };
      return operation.scope === "public" && operation.search === title;
    });
    await dialog(reader).getByRole("searchbox").fill(title);
    expect((await searched).ok()).toBe(true);
    await expect(dialog(reader).getByText("Finding games…")).toHaveCount(0);
    await expect(dialog(reader).getByRole("alert")).toHaveCount(0);
    await expect(publicRow).toHaveCount(0);
    await reader.goto(gameUrl);
    await expect(reader.getByRole("alert")).toBeVisible();
    await expect(runPicker(reader)).toHaveCount(0);
    await copy.goto(copyUrl);
    await expect(runPicker(copy).getByRole("option")).toContainText("Edited");
  } finally {
    await visitor.close();
  }
});

test("finds the oldest duplicate name in My games without a recent-games section", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  const first = await createGame(page, "Duplicate Meadows", "Private");
  await editSeed(page, "17003");
  await requireSaved(page);
  for (const title of ["East Meadows", "West Meadows", "Duplicate Meadows"]) {
    await createGame(page, title, "Private");
  }
  await page.getByRole("button", { name: "Emotiona Studio home" }).click();
  await expectNoRecentGames(page);
  const shortId = new URL(first).pathname.slice(7, 15);
  await page.getByRole("button", { name: "Open game", exact: true }).click();
  await dialog(page).getByRole("searchbox").fill("duplicate meadows");
  await expect(
    dialog(page).getByRole("button", { name: /Duplicate Meadows/iu }),
  ).toHaveCount(2);
  await dialog(page)
    .getByRole("button", { name: new RegExp(shortId, "u") })
    .click();
  await expect(page).toHaveURL(first);
  await expect(seed(page)).toHaveValue("17003");
  await page.getByRole("button", { name: "Emotiona Studio home" }).click();
  await expectNoRecentGames(page);
});

test("restores a variant with its saved source as the comparison default", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInAtWelcome(page, user(testInfo, "saved"));
  await createGame(page, "Saved source and variant", "Private");
  await page
    .getByRole("spinbutton", { name: "Candidate budget", exact: true })
    .fill("110000");
  const original = await generate(page, 1);
  await page
    .getByRole("button", { name: "Start experiment", exact: true })
    .click();
  await expect(
    page.getByRole("slider", { name: "Select generation" }),
  ).toHaveValue("32");
  await page
    .getByRole("button", { name: "Generate variant", exact: true })
    .click();
  await expect(
    runPicker(page).getByRole("option", { name: /Run 2 ·/u }),
  ).toBeAttached();
  await requireSaved(page);
  const variant = await runPicker(page).inputValue();
  expect(variant).not.toBe(original);
  await page.reload();
  await expect(runPicker(page)).toHaveValue(variant);
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Baseline run" }),
  ).toHaveValue(original);
  await expect(
    page.getByRole("option", { name: /Run 1.*Source run/u }),
  ).toBeAttached();
  await expect(page.getByRole("group", { name: "Key results" })).toBeVisible();
});

test("retries a failed save and restore, then resolves both stale-tab conflicts", async ({
  page,
  browser,
}, testInfo) => {
  const owner = user(testInfo, "saved");
  await signInAtWelcome(page, owner);
  const original = await createGame(page, "Recoverable drafts");
  const recoverableFailure = {
    error: { code: "internal_error", message: "Try again.", path: null },
  };
  const attempted: string[] = [];
  await page.route("**/api/games", async (route) => {
    if (gameOperation(route.request()) !== "saveDraft") return route.continue();
    const body = route.request().postData() ?? "";
    attempted.push(body);
    if (attempted.length === 1)
      await route.fulfill({ status: 500, json: recoverableFailure });
    else await route.continue();
  });
  await editSeed(page, "109");
  await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
  const home = page.getByRole("button", { name: "Emotiona Studio home" });
  await home.press("Enter");
  await expect(page).toHaveURL(original);
  await expect(home).toBeFocused();
  await expect(seed(page)).toHaveValue("109");
  await settingsTrigger(page).click();
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(
    settings(page).getByText("Saved", { exact: true }),
  ).toBeVisible();
  await settings(page).getByRole("button", { name: "Close" }).click();
  expect(attempted).toHaveLength(2);
  expect(attempted[0]).toBe(attempted[1]);
  await page.unroute("**/api/games");

  let failRestore = true;
  await page.route("**/api/games", async (route) => {
    if (failRestore && gameOperation(route.request()) === "detail") {
      failRestore = false;
      await route.fulfill({ status: 500, json: recoverableFailure });
    } else await route.continue();
  });
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText("Try again.");
  await page.getByRole("button", { name: "Retry open", exact: true }).click();
  await expect(seed(page)).toHaveValue("109");
  await page.unroute("**/api/games");

  const second = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const newest = await second.newPage();
    await signInAtWelcome(newest, owner);
    await newest.goto(original);
    await expect(seed(newest)).toHaveValue("109");
    await editSeed(newest, "211");
    await requireSaved(newest);
    const sharingWrites: string[] = [];
    newest.on("request", (request) => {
      if (gameOperation(request) === "setVisibility")
        sharingWrites.push(request.postData() ?? "");
    });
    await settingsTrigger(newest).click();
    await settings(newest)
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await expect(
      dialog(newest).getByRole("button", { name: "Cancel", exact: true }),
    ).toBeFocused();
    await editSeed(page, "212");
    await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
    await settingsTrigger(page).click();
    await expect(
      page.getByRole("button", { name: "Save as private copy" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await dialog(page)
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await expect(
      settings(page).getByText("Private", { exact: true }),
    ).toBeVisible();
    await dialog(newest)
      .getByRole("button", { name: "Make private", exact: true })
      .click();
    await expect(newest.getByRole("alert")).toContainText(
      /visibility changed/iu,
    );
    await expect(
      settings(newest).getByText("Private", { exact: true }),
    ).toBeVisible();
    await settings(newest)
      .getByRole("button", { name: "Keep private" })
      .click();
    await expect(settings(newest).getByRole("alert")).toHaveCount(0);
    expect(sharingWrites).toHaveLength(1);
    await newest
      .getByRole("button", { name: "Make public", exact: true })
      .click();
    await expect(dialog(newest)).toContainText(
      /all completed runs and future saved runs/iu,
    );
    await dialog(newest)
      .getByRole("button", { name: "Make public", exact: true })
      .click();
    await expect(
      settings(newest).getByText("Public", { exact: true }),
    ).toBeVisible();
    await settings(newest).getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Save as private copy" }).click();
    await expect(page).not.toHaveURL(original);
    await expect(page).toHaveURL(gamePath);
    await expect(seed(page)).toHaveValue("212");
    await settingsTrigger(page).click();
    await expect(
      settings(page).getByText("Private", { exact: true }),
    ).toBeVisible();

    await page.goto(original);
    await expect(seed(page)).toHaveValue("211");
    await editSeed(newest, "313");
    await requireSaved(newest);
    await editSeed(page, "314");
    await expect(settingsTrigger(page)).toHaveAccessibleName(/Not saved/u);
    await settingsTrigger(page).click();
    await page
      .getByRole("button", { name: "Reload latest", exact: true })
      .click();
    await dialog(page)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(
      settings(page).getByRole("button", { name: "Reload latest" }),
    ).toBeFocused();
    await settings(page).getByRole("button", { name: "Close" }).click();
    await expect(settingsTrigger(page)).toBeFocused();
    await expect(seed(page)).toHaveValue("314");
    await settingsTrigger(page).click();
    await page
      .getByRole("button", { name: "Reload latest", exact: true })
      .click();
    await dialog(page)
      .getByRole("button", { name: "Discard and reload", exact: true })
      .click();
    await expect(seed(page)).toHaveValue("313");
    await expect(page).toHaveURL(original);
  } finally {
    await second.close();
  }
});

test("locks expired edits and clears them after signing in to another account", async ({
  page,
  context,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  const title = "Account locked private";
  const gameUrl = await createGame(page, title, "Private");
  async function expire(value: string) {
    await context.addCookies([
      {
        name: session,
        value: "A".repeat(43),
        domain: new URL(gameUrl).hostname,
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);
    await seed(page).fill(value);
    await expect(
      page.getByText(/Pending work is locked in this tab/iu),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toHaveCount(0);
  }
  await expire("522");
  await signIn(page, user(testInfo, "saved"));
  await expect(seed(page)).toHaveValue("522");
  await requireSaved(page);

  await expire("523");
  await signIn(page, user(testInfo, "reader"));
  await expect(welcome(page)).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/0$/u);
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await page.goto(gameUrl);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(seed(page)).toHaveCount(0);
});
test("keeps samples and tours temporary across return and reload without game writes", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "temporary"));
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  const writes: string[] = [];
  const readOperations = new Set([
    "open",
    "detail",
    "list",
    "runs",
    "run",
    "position",
  ]);
  page.on("request", (request) => {
    const type = gameOperation(request);
    if (type && !readOperations.has(type)) writes.push(type);
  });
  const takeTour = page.getByRole("button", { name: "Take the guided tour" });
  const tour = page.getByRole("heading", {
    name: "Design how a slot pays",
    exact: true,
  });
  const sample = page.getByRole("heading", {
    name: "Solar Ridge",
    exact: true,
  });
  await takeTour.click();
  await expect(tour).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(takeTour).toBeFocused();
  await takeTour.click();
  await expect(tour).toBeVisible();
  await page.reload();
  await expect(welcome(page)).toBeVisible();

  await page.getByRole("button", { name: /Explore Solar Ridge/iu }).click();
  await expect(sample).toBeVisible();
  await page.reload();
  await expect(welcome(page)).toBeVisible();
  expect(writes).toEqual([]);

  const gameUrl = await createGame(page, "Temporary context host", "Private");
  await editSeed(page, "21522");
  await requireSaved(page);
  writes.length = 0;

  const workspaceTour = page.getByRole("button", {
    name: "Guided tour",
    exact: true,
  });
  await workspaceTour.click();
  await page.getByRole("menuitem", { name: "Take the full tour" }).click();
  await expect(tour).toBeVisible();
  await expect(settingsTrigger(page)).toHaveCount(0);
  await expect(page).toHaveURL(gameUrl);
  await page.keyboard.press("Escape");
  await expect(workspaceTour).toBeFocused();
  await expect(seed(page)).toHaveValue("21522");
  await workspaceTour.click();
  await page.getByRole("menuitem", { name: "Take the full tour" }).click();
  await expect(tour).toBeVisible();
  await page.reload();
  await expect(seed(page)).toHaveValue("21522");

  await exploreFromHelp(page);
  await expect(sample).toBeVisible();
  await editSeed(page, "675");
  await page.getByRole("button", { name: "Emotiona Studio home" }).click();
  await expect(seed(page)).toHaveValue("21522");
  await expect(page).toHaveURL(gameUrl);
  await exploreFromHelp(page);
  await expect(sample).toBeVisible();
  const exampleTour = page.getByRole("button", {
    name: "Guided tour",
    exact: true,
  });
  await exampleTour.click();
  await page.getByRole("menuitem", { name: "Take the full tour" }).click();
  const card = page.locator(".tour-card");
  await expect(
    card.getByRole("heading", { name: "Design how a slot pays" }),
  ).toBeVisible();
  await card
    .getByRole("button", { name: "What are we making?" })
    .press("Enter");
  await expect(
    card.getByRole("heading", { name: "Make a pool of results" }),
  ).toBeVisible();
  await expect(page).toHaveURL(gameUrl);
  await card.getByRole("button", { name: "Skip tour" }).press("Enter");
  await expect(exampleTour).toBeFocused();
  await expect(sample).toBeVisible();
  await expect(settingsTrigger(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Return to game", exact: true })
    .click();
  await expect(seed(page)).toHaveValue("21522");
  await exploreFromHelp(page);
  await expect(sample).toBeVisible();
  await page.reload();
  await expect(seed(page)).toHaveValue("21522");
  await expect(page).toHaveURL(gameUrl);
  expect(writes).toEqual([]);

  await page
    .getByRole("button", { name: "Emotiona Studio home", exact: true })
    .click();
  await expect(welcome(page)).toBeVisible();
  await page.getByRole("button", { name: /Explore Solar Ridge/u }).click();
  await expect(sample).toBeVisible();
  await expect(settingsTrigger(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Emotiona Studio home", exact: true })
    .click();
  await expect(welcome(page)).toBeVisible();
  await expectNoRecentGames(page);
  await takeTour.click();
  await expect(tour).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(takeTour).toBeFocused();
  expect(writes).toEqual([]);
});

test("Skip and Finish restore a paused saved game and its public reader", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(100_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInAtWelcome(page, user(testInfo, "saved"));
  const url = await createGame(page, "Tour return workspace");
  const firstId = await generate(page, 1);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await editSeed(page, "48296");
  const latestId = await generate(page, 2);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await editSeed(page, "357159");
  await requireSaved(page);
  await runPicker(page).selectOption(firstId);
  await requireSaved(page);

  async function checkTourReturn(workspace: Page, runId: string, draw: string) {
    const launch = workspace.getByRole("button", {
      name: "Guided tour",
      exact: true,
    });
    const goToDraw = workspace.getByRole("textbox", { name: "Go to draw" });
    await goToDraw.fill(draw);
    await goToDraw.press("Enter");
    const position = workspace.getByRole("slider", { name: "Candidate draw" });
    await expect(position).toHaveValue(draw);
    await expect(runPicker(workspace)).toHaveValue(runId);
    const originalHistory = await workspace.evaluate(() => history.length);
    const writes: string[] = [];
    workspace.on("request", (request) => {
      const operation = gameOperation(request);
      if (
        operation &&
        !["open", "detail", "list", "runs", "run"].includes(operation)
      )
        writes.push(operation);
    });

    async function enter() {
      await launch.focus();
      const scroll = await workspace.evaluate(() => {
        window.scrollTo(0, 300);
        return window.scrollY;
      });
      expect(scroll).toBeGreaterThan(0);
      await workspace.keyboard.press("Enter");
      await expect(
        workspace.getByRole("menuitem", { name: "Take the full tour" }),
      ).toBeFocused();
      await workspace.keyboard.press("Enter");
      await expect(tour).toHaveAttribute("data-tour-stop", "welcome");
      await expect(tour).toBeVisible();
      await expect(workspace).toHaveURL(url);
      return scroll;
    }

    async function restored(scroll: number) {
      await expect(launch).toBeFocused();
      await expect(workspace).toHaveURL(url);
      await expect(runPicker(workspace)).toHaveValue(runId);
      await expect(position).toHaveValue(draw);
      await expect(
        workspace.getByRole("button", { name: "Resume", exact: true }),
      ).toBeVisible();
      await expect
        .poll(() => workspace.evaluate(() => window.scrollY))
        .toBe(scroll);
      expect(await workspace.evaluate(() => history.length)).toBe(
        originalHistory,
      );
      expect(writes).toEqual([]);
    }

    const tour = workspace.locator(".tour-card[data-tour-stop]:visible");
    const primary = tour.locator(".tour-card-actions .button-primary");
    const skipScroll = await enter();
    await tour.getByRole("button", { name: "Skip tour" }).press("Enter");
    await restored(skipScroll);

    const finishScroll = await enter();
    for (;;) {
      const skipExercise = tour.getByRole("button", {
        name: "Skip this exercise",
      });
      await expect(primary.or(skipExercise)).toBeVisible();
      const id = await tour.getAttribute("data-tour-stop");
      const target = await tour.getAttribute("data-tour-target");
      if (await skipExercise.isVisible()) {
        await skipExercise.press("Enter");
      } else {
        await expect(primary).toBeFocused();
        const finishing = (await primary.textContent()) === "Finish";
        await workspace.keyboard.press("Enter");
        if (finishing) break;
      }
      await expect(
        tour.and(
          workspace.locator(
            `[data-tour-stop='${id}'][data-tour-target='${target}']`,
          ),
        ),
      ).toHaveCount(0);
    }
    const finished = workspace.getByRole("button", {
      name: "Return to studio",
    });
    await expect(finished).toBeFocused();
    await finished.press("Enter");
    await restored(finishScroll);
  }

  await checkTourReturn(page, firstId, "123456");
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await expect(seed(page)).toHaveValue("357159");

  const readerContext = await browser.newContext({
    baseURL: new URL(url).origin,
    viewport: page.viewportSize(),
    reducedMotion: "reduce",
  });
  try {
    const reader = await readerContext.newPage();
    await signInAtWelcome(reader, user(testInfo, "reader"));
    await reader.goto(url);
    await expect(reader.getByText(/View only/u)).toBeVisible();
    await checkTourReturn(reader, latestId, "234567");
    await expect(settingsTrigger(reader)).toHaveCount(0);
    await expect(seed(reader)).toHaveCount(0);
  } finally {
    await readerContext.close();
  }
});

test("keeps Symbol work in the tab while Fixed payouts remain saved", async ({
  page,
}, testInfo) => {
  await page.route("**/api/games", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const { version, context } = (await response.json()) as {
      version: number;
      context: string;
    };
    await route.fulfill({ response, json: { version, context } });
  });
  await signInAtWelcome(page, user(testInfo, "saved"));
  const url = await createGame(page, "Fixed and Symbol drafts", "Private");
  await editSeed(page, "22941");
  await requireSaved(page);

  const writes: string[] = [];
  page.on("request", (request) => {
    const type = gameOperation(request);
    if (
      type &&
      ["saveDraft", "setSelection", "appendRun", "replaceSwaps"].includes(type)
    ) {
      writes.push(type);
    }
  });
  const model = page.getByRole("combobox", { name: "Generation model" });
  await model.selectOption("Symbols");
  await expect(page.getByText("Session only", { exact: true })).toBeVisible();
  await editSeed(page, "917");
  await page.getByRole("spinbutton", { name: "Candidate budget" }).fill("12");
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeEnabled({ timeout: 15_000 });
  await generate.click();
  await expect(
    runPicker(page).getByRole("option", { name: "Run 1 · Symbols · 12 draws" }),
  ).toBeAttached();
  const symbolRun = await runPicker(page).inputValue();
  await requireSaved(page, "Fixed-payout game saved");

  await exploreFromHelp(page);
  await expect(
    page.getByRole("heading", { name: "Solar Ridge", exact: true }),
  ).toBeVisible();
  const newGame = await openWorkspaceAction(page, "New game");
  const warning = page.getByRole("alertdialog", {
    name: "Leave session-only changes?",
  });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(newGame).toBeFocused();
  const signOut = await openWorkspaceAction(page, "Sign out");
  await expect(
    warning.getByRole("button", { name: "Discard and sign out" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(signOut).toBeFocused();
  await page
    .getByRole("button", { name: "Return to game", exact: true })
    .click();
  await expect(runPicker(page)).toHaveValue(symbolRun);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await expect(seed(page)).toHaveValue("917");
  await model.selectOption("Fixed payouts");
  await expect(seed(page)).toHaveValue("22941");
  await model.selectOption("Symbols");
  await expect(seed(page)).toHaveValue("917");
  expect(writes).toEqual([]);

  const beforeUnload = page.waitForEvent("dialog");
  const reload = page.reload();
  const confirmation = await beforeUnload;
  expect(confirmation.type()).toBe("beforeunload");
  await confirmation.accept();
  await reload;
  await expect(page).toHaveURL(url);
  await expect(model).toHaveValue("Fixed payouts");
  await expect(seed(page)).toHaveValue("22941");
  await expect(runPicker(page)).toHaveCount(0);
  expect(writes).toEqual([]);
});
test("preserves mixed run order when a failed saved catalog is restored", async ({
  page,
}, testInfo) => {
  await signInAtWelcome(page, user(testInfo, "saved"));
  await createGame(page, "Delayed catalog", "Private");
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  const generateRun = page.getByRole("button", {
    name: "Generate",
    exact: true,
  });
  await budget.fill("18");
  const originalId = await generate(page, 1);
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await editSeed(page, "2341");
  await requireSaved(page);

  let catalogAvailable = false;
  await page.route("**/api/games", async (route) => {
    if (gameOperation(route.request()) !== "runs" || catalogAvailable)
      return route.continue();
    await route.fulfill({
      status: 500,
      json: {
        error: {
          code: "internal_error",
          message: "Catalog temporarily unavailable.",
          path: null,
        },
      },
    });
  });
  await page.reload();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Catalog temporarily unavailable." }),
  ).toBeVisible();
  const model = page.getByRole("combobox", { name: "Generation model" });
  await model.selectOption("Symbols");
  await expect(seed(page)).toHaveValue("48291");
  await budget.fill("200");
  await page.getByRole("spinbutton", { name: "Retained pool size" }).fill("10");
  await expect(generateRun).toBeEnabled({ timeout: 15_000 });
  await generateRun.click();
  await expect(
    runPicker(page).getByRole("option", { name: /Symbols.*200 draws/iu }),
  ).toBeAttached();
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await model.selectOption("Fixed payouts");
  await budget.fill("19");
  await expect(generateRun).toBeEnabled();
  await generateRun.click();
  await expect(
    runPicker(page).getByRole("option", { name: /19 draws/iu }),
  ).toBeAttached();
  await requireSaved(page);

  catalogAvailable = true;
  await page
    .getByRole("button", { name: "Retry restore", exact: true })
    .click();
  await expect(runPicker(page).getByRole("option")).toHaveText([
    "Run 1 · 18 draws",
    "Run 2 · Symbols · 200 draws",
    "Run 3 · 19 draws",
  ]);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Compare runs" }),
  ).toContainText("Active run Run 3 · Fixed payouts · 19 draws");
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline.getByRole("option")).toHaveText([
    "Choose a baseline",
    "Run 1 · Fixed payouts · 18 draws",
    "Run 2 · Symbols · 200 draws",
  ]);

  const writes: string[] = [];
  page.on("request", (request) => {
    const type = gameOperation(request);
    if (!type) return;
    const { operation } = request.postDataJSON() as {
      operation: { operationId?: string };
    };
    if (operation.operationId) writes.push(type);
  });
  const picker = runPicker(page);
  const symbolLabel = "Run 2 · Symbols · 200 draws";
  await picker.selectOption({ label: symbolLabel });
  const symbolId = await picker.inputValue();
  await expect(compare).toBeVisible();
  await page.getByRole("button", { name: "Buckets", exact: true }).click();
  const lookup = page.getByRole("textbox", { name: "Find seed" });
  await lookup.fill("48,308");
  await lookup.press("Enter");
  await page
    .getByRole("button", { name: "Select retained seed 48,308" })
    .click();
  await page
    .getByRole("button", { name: "Select discarded seed 48,345" })
    .click();
  await page.getByRole("button", { name: "Swap seeds", exact: true }).click();
  await expect(picker.getByRole("option")).toHaveText([
    "Run 1 · 18 draws",
    "Run 2 · Symbols · Edited · 200 draws",
    "Run 3 · 19 draws",
  ]);
  await expect(picker).toHaveValue(symbolId);
  await expect(
    page.getByRole("button", { name: "Select retained seed 48,345" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo last swap" }).click();
  await expect(picker.getByRole("option")).toHaveText([
    "Run 1 · 18 draws",
    symbolLabel,
    "Run 3 · 19 draws",
  ]);
  await expect(picker).toHaveValue(symbolId);
  await expect(
    page.getByRole("button", { name: "Select retained seed 48,308" }),
  ).toBeVisible();

  await compare.click();
  await requireSaved(page);
  await expect(baseline).toHaveValue("");
  await expect(baseline.getByRole("option")).toHaveText([
    "Choose a baseline",
    "Run 1 · Fixed payouts · 18 draws",
    "Run 3 · Fixed payouts · 19 draws",
  ]);
  const restored = page.waitForResponse(
    (response) => gameOperation(response.request()) === "run",
  );
  const compared = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v2/compare" &&
      response.request().method() === "POST",
  );
  await baseline.selectOption(originalId);
  const read = await restored;
  expect(read.status()).toBe(200);
  expect(read.request().postDataJSON() as unknown).toMatchObject({
    operation: { type: "run", runId: originalId },
  });
  const comparison = await compared;
  expect(comparison.status()).toBe(200);
  expect(comparison.request().postDataJSON() as unknown).toMatchObject({
    active: { apiVersion: 2, spec: { budget: 200 }, swaps: [] },
    baseline: { apiVersion: 1, spec: { budget: 18 }, swaps: [] },
  });
  const result = (await comparison.json()) as CrossModelResult;
  expect(result.keys).toEqual(expect.arrayContaining(["1/2", "16/5"]));
  expect(result.active.candidates.count).toBe(200);
  expect(result.baseline.candidates.count).toBe(18);
  await expect(
    page.getByRole("table", { name: "Candidates" }).getByRole("row", {
      name: "Count 200 18 +182",
    }),
  ).toBeVisible();
  await expect(picker).toHaveValue(symbolId);
  await expect(baseline).toHaveValue(originalId);
  expect(writes).toEqual(["setSelection", "replaceSwaps", "replaceSwaps"]);
});
