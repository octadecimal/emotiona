// Whole games described in Ask Studio. One journey on each screen asks the
// recorded source; the others answer the chat request themselves, because a
// server takes ten messages a minute from one account and the other chat specs
// share it.

import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import {
  closeDraftMenu,
  gameMenuTrigger,
  openDraftMenu,
  openSavedHistory,
  saveDraft,
  undoDraft,
} from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const request =
  "design me a new game: high volatility, free spins, 8 symbols, 96% RTP";
const newName = "High-volatility Free Spins";

/** Answers chat messages with a new game of the kind of wins given. */
async function answerNewGame(page: Page, wins: "lines" | "ways" = "lines") {
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({
          reply: {
            kind: "new-game",
            say: [],
            name: "Night Orchard",
            reels: null,
            rows: null,
            wins,
            symbols: [],
            freeSpins: null,
            holdSpin: null,
            features: ["cascades"],
            lines: null,
            rtp: "96",
            volatility: "medium",
          },
        }),
        model: null,
        cost: null,
      },
    });
  });
}

const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask Studio", exact: true });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Ask Studio", exact: true });
const card = (page: Page) =>
  page.getByRole("article", { name: "New game proposal" });
const savesDraft = (request: Request) =>
  request.postData()?.includes('"saveVersionedDraft"') ?? false;
const baseline = (page: Page) =>
  page.getByRole("button", { name: /^Baseline ?Version/u });
const paytable = (page: Page) =>
  page.getByRole("table", { name: "Paytable" }).innerText();
const openPaytable = (page: Page) =>
  page.getByRole("button", { name: "Paytable", exact: true }).click();

async function openOrchard(page: Page) {
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(askButton(page)).toBeVisible();
  await openPaytable(page);
}

async function ask(page: Page, message: string) {
  await askButton(page).click();
  const field = bar(page).getByRole("textbox", { name: "Ask Studio" });
  await field.fill(message);
  await field.press("Enter");
}

const typeAward = async (page: Page, award: string) => {
  await page.getByRole("button", { name: /^Bell, 5 matches,/u }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const lock = inspector.getByRole("switch", { name: "Lock" });
  if (!(await lock.isChecked())) await lock.click();
  await inspector.getByLabel("Award ×").fill(award);
  return page.getByRole("group", { name: "Pending paytable award actions" });
};

test.describe("on a desktop", { tag: "@desktop" }, () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("replaces a saved game in one undo step, and the save only on Save", async ({
    page,
  }) => {
    await openOrchard(page);
    await saveDraft(page, "Chat keeper");
    const history = await openSavedHistory(page, "Revisions");
    await history.getByLabel("Revision name").fill("Baseline");
    await history.getByRole("button", { name: "Name revision" }).click();
    await expect(baseline(page)).toBeVisible();
    await closeDraftMenu(page);
    const before = await paytable(page);
    await ask(page, request);

    await expect(card(page)).toContainText(`New game: ${newName}`);
    await expect(card(page)).toContainText("Star (scatter)");
    await expect(
      card(page).getByRole("rowheader", { name: "Natural RTP" }),
    ).toBeVisible();
    expect(await paytable(page)).toBe(before);

    await card(page).getByRole("button", { name: "Replace this game" }).click();
    await expect(bar(page).getByText("Replaced this game")).toBeVisible();
    const after = await paytable(page);
    expect(after).toContain("Crown");
    await expect(gameMenuTrigger(page)).toContainText("Chat keeper");

    await undoDraft(page);
    expect(await paytable(page)).toBe(before);
    await bar(page).getByRole("button", { name: "Redo" }).click();
    expect(await paytable(page)).toBe(after);

    // An edit saves itself in under a second. This waits for Save, and leaving
    // without one asks first and keeps the saved game as it was.
    await expect(
      page.waitForRequest(savesDraft, { timeout: 2_500 }),
    ).rejects.toThrow("Timeout");
    const menu = await openDraftMenu(page);
    await expect(
      menu.getByText("so your changes wait until you save"),
    ).toBeVisible();
    await closeDraftMenu(page);
    const warned = page.waitForEvent("dialog").then(async (dialog) => {
      await dialog.accept();
      return dialog.type();
    });
    await page.reload();
    expect(await warned).toBe("beforeunload");
    await openPaytable(page);
    expect(await paytable(page)).toBe(before);

    await ask(page, request);
    await card(page).getByRole("button", { name: "Replace this game" }).click();
    await expect(bar(page).getByText("Replaced this game")).toBeVisible();
    await saveDraft(page);
    await page.reload();
    await openPaytable(page);
    expect(await paytable(page)).toBe(after);
    await expect(gameMenuTrigger(page)).toContainText("Chat keeper");
    await openSavedHistory(page, "Revisions");
    await expect(baseline(page)).toBeVisible();
  });

  test("creates a game apart from one with unsaved changes", async ({
    page,
  }) => {
    await openOrchard(page);
    await answerNewGame(page);
    await ask(page, "a medium orchard at night with cascades");
    await expect(card(page)).toContainText("New game: Night Orchard");
    await expect(card(page)).toContainText("Cascades");

    // An unapplied edit is never lost: Replace waits, and Create asks.
    const pending = await typeAward(page, "77");
    const replace = card(page).getByRole("button", {
      name: "Replace this game",
    });
    await expect(replace).toBeDisabled();
    await expect(card(page)).toContainText(
      "Apply or discard your unapplied edit first.",
    );
    const create = card(page).getByRole("button", {
      name: "Create as new game",
    });
    const question = page.getByRole("alertdialog");
    await create.click();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(create).toBeFocused();
    await pending.getByRole("button", { name: "Apply" }).click();
    await expect(replace).toBeEnabled();

    await create.click();
    await question.getByRole("button", { name: "Discard and open" }).click();
    await expect(gameMenuTrigger(page)).toContainText("Night Orchard");
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByText("Draft · not saved").first()).toBeVisible();

    // Only this tab holds it, so leaving asks too.
    await page.getByRole("button", { name: "Emotiona Studio home" }).click();
    await expect(question).toBeVisible();
  });

  test("offers a starter for a game it can't build", async ({ page }) => {
    await openOrchard(page);
    await answerNewGame(page, "ways");
    await ask(page, "a ways game");
    await expect(bar(page)).toContainText("Nothing changed.");
    await bar(page)
      .getByRole("button", { name: "Start from Solar 243 Ways" })
      .click();
    await expect(gameMenuTrigger(page)).toContainText("Solar 243 Ways");
  });
});

test.describe("on a phone", { tag: "@phone" }, () => {
  test("replaces, undoes and creates from the sheet", async ({ page }) => {
    await openOrchard(page);
    const before = await paytable(page);
    await ask(page, request);
    await expect(
      sheet(page).getByRole("article", { name: "New game proposal" }),
    ).toBeVisible();
    const overflow = await sheet(page).evaluate((element) =>
      Math.max(
        ...[element, ...element.querySelectorAll("*")].map(
          (item) => item.getBoundingClientRect().right - innerWidth,
        ),
      ),
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await card(page).getByRole("button", { name: "Replace this game" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(bar(page).getByText("Replaced this game")).toBeVisible();
    await bar(page).getByRole("button", { name: "Undo" }).click();
    expect(await paytable(page)).toBe(before);

    await answerNewGame(page);
    const field = bar(page).getByRole("textbox", { name: "Ask Studio" });
    await field.fill("a medium orchard at night");
    await field.press("Enter");
    await card(page)
      .getByRole("button", { name: "Create as new game" })
      .click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByText("Night Orchard").first()).toBeVisible();
  });
});
