import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  expandManageGame,
  isPhoneViewport,
  openDraftMenu,
  saveDraft,
} from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const ask = (page: Page) =>
  page.getByRole("button", { name: "Ask Studio", exact: true });
const field = (page: Page) =>
  page.getByRole("textbox", { name: /^(Ask|Message) Studio$/u });
const log = (page: Page) => page.getByRole("log", { name: "Conversation" });
const exact = "make 5 cherries pay 10x";
const proposal = "make Cherry pay a bit more";

async function start(page: Page) {
  await page.context().route("**/api/studio/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const request = route.request().postDataJSON() as { message: string };
    const reply =
      request.message === exact || request.message === proposal
        ? {
            kind: "edit",
            edits: [
              {
                symbol: "s1",
                count: 5,
                award: request.message === exact ? "10" : "12",
                mode: null,
              },
            ],
          }
        : {
            kind: "cant",
            reason: "unsupported",
            say: [{ kind: "words", words: "A recorded answer" }],
          };
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({ reply }),
        model: null,
        cost: "0.015",
      },
    });
  });
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
}

async function send(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press("Enter");
}

test("first save, tab snapshots, clearing and deletion @desktop", async ({
  page,
  context,
}) => {
  await start(page);
  await ask(page).click();
  await send(page, "Can I make this game sing?");
  await expect(page.getByText("A recorded answer")).toBeVisible();
  await saveDraft(page, "Conversation keeper");
  const gameUrl = page.url();
  await page.reload();
  await ask(page).click();
  await expect(log(page).getByText("A recorded answer")).toBeVisible();
  await expect(
    log(page).getByText(/Kept on this device for Conversation keeper/u),
  ).toBeAttached();
  await expect(
    log(page).getByText("OpenRouter charged $0.015 for this reply."),
  ).toBeAttached();

  const other = await context.newPage();
  await other.goto(gameUrl);
  await ask(other).click();
  await expect(log(other).getByText("A recorded answer")).toBeVisible();

  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(
    log(page).getByText(
      "The earlier conversation for Conversation keeper was cleared from this device. The game is unchanged.",
    ),
  ).toBeVisible();
  await expect(log(other).getByText("A recorded answer")).toBeVisible();
  // The other tab retains its snapshot and writes it as a whole only on its next action.
  await send(other, "A second tab writes last");
  await expect(log(other).getByText("A recorded answer")).toHaveCount(2);
  await other.close();
  await page.reload();
  await ask(page).click();
  await expect(log(page).getByText("A second tab writes last")).toBeAttached();

  const menu = await openDraftMenu(page);
  if (isPhoneViewport(page)) await expandManageGame(menu);
  await menu
    .getByRole("button", { name: "Delete permanently", exact: true })
    .first()
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete permanently" })
    .click();
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).filter((key) =>
          key.startsWith("emotiona:chat-history:"),
        ),
      ),
    )
    .toEqual([]);
});

test("restores an applied note and rebuilds a waiting proposal in the phone sheet @phone", async ({
  page,
}) => {
  await start(page);
  await ask(page).click();
  await send(page, exact);
  await expect(
    page
      .getByRole("log", { name: "Latest reply" })
      .getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  await send(page, proposal);
  const sheet = page.getByRole("dialog", { name: "Ask Studio", exact: true });
  await expect(
    sheet.getByRole("button", { name: "Apply", exact: true }),
  ).toBeVisible();
  await sheet.getByRole("button", { name: "Collapse", exact: true }).click();
  await saveDraft(page, "Phone conversation");
  await page.reload();
  await ask(page).click();
  await expect(
    sheet.getByRole("button", { name: "Apply", exact: true }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("article", { name: "Applied change" }),
  ).toBeAttached();
  await expect(
    sheet.getByRole("button", { name: "Undo", exact: true }),
  ).toHaveCount(0);
  await sheet.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(sheet.getByRole("heading", { name: "New chat" })).toBeVisible();
});

test("carries the restored draft conversation onto its first save with chat closed @desktop", async ({
  page,
}) => {
  await start(page);
  await ask(page).click();
  await send(page, "Remember this unsaved conversation");
  await expect(page.getByText("A recorded answer")).toBeVisible();
  await page.reload();
  await expect(field(page)).toHaveCount(0);
  await saveDraft(page, "Saved with Ask Studio closed");
  // It moves with the save, not only once the chat opens.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.values(localStorage).some((value) =>
          String(value).includes("Remember this unsaved conversation"),
        ),
      ),
    )
    .toBe(true);
  await page.reload();
  await ask(page).click();
  await expect(
    log(page).getByText("Remember this unsaved conversation"),
  ).toBeAttached();
  await expect(log(page).getByText("A recorded answer")).toBeVisible();
});

test("stores a reply that arrives while Playtest has removed the dock @desktop", async ({
  page,
}) => {
  await start(page);
  await saveDraft(page, "Reply during Playtest");
  const gameUrl = page.url();
  let release = () => {};
  let requested = () => {};
  const waitForSend = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const waitForPlaytest = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/studio/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    requested();
    await waitForPlaytest;
    return route.fallback();
  });
  await ask(page).click();
  await send(page, "A reply while Playtest is open");
  await waitForSend;
  await page
    .getByRole("button", { name: "Playtest", exact: true })
    .first()
    .click();
  await expect(field(page)).toHaveCount(0);
  release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((key) =>
          localStorage.getItem(key)?.includes("A recorded answer"),
        ),
      ),
    )
    .toBe(true);
  await page.goto(gameUrl);
  await ask(page).click();
  await expect(log(page).getByText("A recorded answer")).toBeVisible();
});
