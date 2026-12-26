// Questions, choices and hand-offs in Ask Studio. The page answers with the
// recorded source's replies, because a server takes ten messages a minute from
// one account and the other chat specs share it.

import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { undoDraft } from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const recorded = JSON.parse(
  readFileSync(
    new URL("../../api/src/chat/recorded.json", import.meta.url),
    "utf8",
  ),
) as { messages: { message: string; reply: unknown }[] };

const question = "why is my hit rate so low?";
const vague = "make cherries pay more";
const search = "generate 10,000 rounds";
const jobs = "/api/generation/jobs";
const target = "target 94% RTP with medium volatility";

const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Ask Studio", exact: true });
const cherry = (page: Page) =>
  page.getByRole("button", { name: /^Cherry, 5 matches,/u });
const paytable = (page: Page) =>
  page.getByRole("table", { name: "Paytable" }).innerText();
const earlier = { name: "Before last proposal" };

/**
 * The mockup's game: Orchard with Free Spins, on its paytable. Returns the
 * searches this page starts. Generate's own list also shows those of other
 * specs, because they share the account.
 */
async function openGame(page: Page) {
  const started: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith(jobs))
      started.push(request.url());
  });
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const sent = route.request().postDataJSON() as { message: string };
    const found = recorded.messages.find(
      ({ message }) => message === sent.message,
    );
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify(found?.reply),
        model: null,
        cost: null,
      },
    });
  });
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page.getByRole("button", { name: "Ask Studio", exact: true }).click();
  return started;
}

async function ask(page: Page, message: string) {
  const field = page.getByRole("textbox", { name: /^(Ask|Message) Studio$/u });
  await field.fill(message);
  await field.press("Enter");
}

/** Generate is ready for the search from the chat, and nothing runs. */
async function expectSearchReady(page: Page, started: string[], phone = false) {
  if (phone)
    await page.getByRole("button", { name: "Budget", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start search", exact: true }),
  ).toBeEnabled();
  await expect(page.getByLabel("Seed limit", { exact: true })).toHaveValue(
    "10000",
  );
  expect(started).toEqual([]);
}

test.describe("on a desktop", { tag: "@desktop" }, () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("answers from Studio's figures and compares with the last proposal", async ({
    page,
  }) => {
    await openGame(page);
    const before = await paytable(page);
    await ask(page, question);
    await expect(bar(page).getByText(/^Hit rate [\d.]+%/u)).toBeVisible();
    await expect(bar(page).getByText("No change")).toBeVisible();
    await bar(page).getByRole("button", { name: "Read answer" }).click();
    const answer = bar(page).getByRole("article", { name: "Answer" });
    await expect(
      answer.getByRole("columnheader", { name: "Share of spins" }),
    ).toBeVisible();
    await expect(answer.getByRole("columnheader", earlier)).toHaveCount(0);
    expect(await paytable(page)).toBe(before);

    await ask(page, target);
    await bar(page).getByRole("button", { name: "Apply" }).click();
    await page.getByRole("button", { name: "Apply anyway" }).click();
    // Applying steps back to the bar.
    await ask(page, question);
    await bar(page).getByRole("button", { name: "Read answer" }).click();
    await expect(
      answer.last().getByRole("columnheader", earlier),
    ).toBeVisible();
  });

  test("takes a choice as one undo step, and only for the game it was offered on", async ({
    page,
  }) => {
    await openGame(page);
    const before = await cherry(page).getAttribute("aria-label");
    await ask(page, vague);
    const twelve = bar(page).getByRole("button", { name: "5 × Cherry → 12×" });
    await expect(twelve).toBeEnabled();

    // Undoing Free Spins changes the game under the offer; Redo restores it.
    await undoDraft(page);
    await expect(twelve).toBeDisabled();
    await expect(bar(page).getByText(/^The game changed after/u)).toBeVisible();
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Redo", exact: true })
      .first()
      .click();
    await expect(twelve).toBeEnabled();

    await twelve.dblclick();
    await expect(cherry(page)).toHaveAccessibleName(/12×/u);
    await undoDraft(page);
    expect(await cherry(page).getAttribute("aria-label")).toBe(before);
  });

  test("hands a search to Generate without starting it", async ({ page }) => {
    const started = await openGame(page);
    await ask(page, search);
    await bar(page)
      .getByRole("button", { name: "Open Generate with 10,000 rounds" })
      .click();
    await expectSearchReady(page, started);
  });
});

test.describe("on a phone", { tag: "@phone" }, () => {
  test("answers, asks which, and hands over from the sheet", async ({
    page,
  }) => {
    const started = await openGame(page);
    await ask(page, question);
    await bar(page).getByRole("button", { name: "Read answer" }).click();
    await expect(
      sheet(page).getByRole("article", { name: "Answer" }),
    ).toBeVisible();
    await ask(page, vague);
    const twelve = sheet(page).getByRole("button", {
      name: "5 × Cherry → 12×",
    });
    await twelve.click();
    await expect(twelve).toHaveAttribute("aria-pressed", "true");
    await expect(
      sheet(page).getByRole("article", { name: "Applied change" }),
    ).toBeVisible();
    await ask(page, search);
    const open = sheet(page).getByRole("button", {
      name: "Open Generate with 10,000 rounds",
    });
    await expect(open).toBeVisible();
    const overflow = await sheet(page).evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await open.click();
    await expect(sheet(page)).toHaveCount(0);
    await expectSearchReady(page, started, true);
  });
});
