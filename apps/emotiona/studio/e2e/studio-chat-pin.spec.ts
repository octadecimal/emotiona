// Ask Studio pinned beside the inspector. Only root is offered the chat, so
// these sign in as root, and they answer the chat's requests themselves so the
// account's limit of messages stays with the other specs.

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import { askButton, openOrchard, pinButton, stage } from "./pinned-chat";

test.use({
  storageState: { cookies: [], origins: [] },
  viewport: { width: 1440, height: 900 },
});

const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const column = (page: Page) =>
  page.getByRole("complementary", { name: "Ask Studio, pinned" });
const barField = (page: Page) =>
  bar(page).getByRole("textbox", { name: "Ask Studio" });
const columnField = (page: Page) =>
  column(page).getByRole("textbox", { name: "Message Studio" });
const unpinButton = (page: Page) =>
  page.getByRole("button", { name: "Unpin: return to the bar" });
const width = async (page: Page, pixels: number) =>
  page.setViewportSize({ width: pixels, height: 900 });

const caret = (page: Page) =>
  page.evaluate(() => {
    const field = document.activeElement;
    return field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement
      ? [field.value, field.selectionStart, field.selectionEnd]
      : null;
  });

/** Holds chat messages until released, then answers that nothing answers. */
async function holdMessages(page: Page) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route("**/api/studio/chat", async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await gate;
    await route.fulfill({
      json: {
        version: 1,
        status: "error",
        error: "failed",
        resetsAt: null,
      },
    });
  });
  return { release, sent: () => sent };
}

test("the chat moves to the column and back with its place @desktop", async ({
  page,
}) => {
  await openOrchard(page);
  const messages = await holdMessages(page);
  await askButton(page).click();
  await barField(page).fill("make it more volatile");
  await barField(page).press("Enter");
  await expect.poll(messages.sent).toBe(1);
  await barField(page).fill("then make 5 cherries pay 10x");
  await barField(page).evaluate((field: HTMLInputElement) =>
    field.setSelectionRange(5, 9),
  );

  await pinButton(page).click();
  await expect(column(page)).toBeVisible();
  await expect(columnField(page)).toBeFocused();
  expect(await caret(page)).toEqual(["then make 5 cherries pay 10x", 5, 9]);
  await expect(column(page).getByText("Pinned · opens here")).toBeVisible();
  await expect(askButton(page)).toHaveAttribute("aria-pressed", "true");
  const size = async () => (await column(page).boundingBox())?.width;
  expect(await size()).toBe(360);

  // Below 1500px the rail shows icons only, and the saved setting stays.
  const rail = page.getByRole("button", {
    name: "Expand rail (unpin the chat first)",
  });
  await expect(rail).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Tab");
  await width(page, 1500);
  await expect(
    page.getByRole("button", { name: "Collapse rail" }),
  ).toBeVisible();
  await width(page, 1319);
  await expect.poll(size).toBe(320);
  await columnField(page).focus();

  // Across 1200px the same text, caret and message go to the bar and back.
  await width(page, 1199);
  await expect(column(page)).toBeHidden();
  await expect(bar(page).getByText("Pinned · shown here")).toBeVisible();
  await expect(barField(page)).toBeFocused();
  expect(await caret(page)).toEqual(["then make 5 cherries pay 10x", 5, 9]);
  await expect(bar(page).getByText("make it more volatile")).toBeVisible();
  await width(page, 1200);
  await expect(columnField(page)).toBeFocused();
  expect(await caret(page)).toEqual(["then make 5 cherries pay 10x", 5, 9]);
  expect(messages.sent()).toBe(1);
  messages.release();
  await expect(column(page).getByRole("log")).toContainText(
    "make it more volatile",
  );

  // Escape leaves the column open and goes back to the workspace.
  await stage(page, "Targets").click();
  await stage(page, "Game").focus();
  await page.keyboard.press("/");
  await expect(columnField(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(stage(page, "Game")).toBeFocused();
  await expect(column(page)).toBeVisible();

  // The pin is kept, and hiding the column keeps it too.
  await page.reload();
  await expect(column(page)).toBeVisible();
  await column(page)
    .getByRole("button", { name: "Hide Ask Studio (stays pinned)" })
    .click();
  await expect(column(page)).toBeHidden();
  await askButton(page).click();
  await expect(columnField(page)).toBeFocused();
  await columnField(page).fill("kept");
  await unpinButton(page).click();
  await expect(column(page)).toBeHidden();
  await expect(barField(page)).toHaveValue("kept");
  await width(page, 1100);
  await expect(
    page.getByRole("button", {
      name: "Pin beside the inspector (needs a window 1200px or wider)",
    }),
  ).toHaveAttribute("aria-disabled", "true");
});

test("a waiting card and its preview stay through a pin @desktop", async ({
  page,
}) => {
  let sent = 0;
  await page.route("**/api/studio/chat", async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({
          reply: {
            kind: "edit",
            edits: [{ symbol: "s1", count: 5, award: "77", mode: null }],
          },
        }),
        model: null,
        cost: null,
      },
    });
  });
  await openOrchard(page);
  await stage(page, "Game").click();
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await askButton(page).click();
  await barField(page).fill("make five cherries pay 77");
  await barField(page).press("Enter");
  const card = (chat: typeof bar) =>
    chat(page).getByRole("article", { name: "Proposal" });
  await card(bar).getByRole("button", { name: "Preview in paytable" }).click();
  const preview = page.getByRole("status", { name: "Preview" });
  await expect(preview).toContainText("proposed, not applied");

  await pinButton(page).click();
  // Crossing 1200px mounts nothing again, so focus and open questions stay.
  await card(column).evaluate((element) =>
    element.setAttribute("data-kept", ""),
  );
  const apply = page.getByRole("button", { name: "Apply", exact: true }).last();
  for (const control of [apply, unpinButton(page)]) {
    await control.focus();
    for (const pixels of [1199, 1200]) {
      await width(page, pixels);
      await expect(control).toBeFocused();
      await expect(page.locator("[data-kept]")).toBeVisible();
    }
  }
  for (const pixels of [1440, 1199, 1200]) {
    await width(page, pixels);
    const chat = pixels < 1200 ? bar : column;
    await expect(card(chat)).toBeVisible();
    await expect(preview).toContainText("proposed, not applied");
  }
  // A card that waits keeps the unpinned bar expanded.
  await unpinButton(page).click();
  await expect(card(bar)).toBeVisible();
  await expect(preview).toContainText("proposed, not applied");
  expect(sent).toBe(1);

  // A card settled in the column leaves the column in place.
  await width(page, 1440);
  await pinButton(page).click();
  await card(column)
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(preview).toBeHidden();
  await expect(column(page)).toBeVisible();
  await expect(columnField(page)).toBeFocused();
});

test("a pinned chat comes back whole below 1200px @desktop", async ({
  page,
}) => {
  await openOrchard(page);
  await askButton(page).click();
  await pinButton(page).click();
  const whole = bar(page).getByRole("log", { name: "Conversation" });

  // The window shrinks while Playtest has the dock unmounted.
  const playtest = page
    .getByRole("button", { name: "Playtest", exact: true })
    .first();
  await playtest.click();
  await expect(column(page)).toBeHidden();
  await width(page, 1100);
  await playtest.click();
  await expect(whole).toBeVisible();

  // It still collapses there, and is whole again after the column.
  await bar(page).getByRole("button", { name: "Collapse" }).click();
  await expect(whole).toBeHidden();
  await width(page, 1200);
  await expect(column(page)).toBeVisible();
  await width(page, 1199);
  await expect(whole).toBeVisible();

  // A phone keeps its compact bar, and turned wider shows the whole chat.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await askButton(page).click();
  await expect(
    page.getByRole("button", { name: "Open the conversation" }),
  ).toBeVisible();
  await width(page, 900);
  await expect(whole).toBeVisible();
});

test("a phone shows a pinned chat's sheet only for a waiting card @desktop", async ({
  page,
}) => {
  await openOrchard(page);
  await askButton(page).click();
  await pinButton(page).click();
  const sheet = page.getByRole("dialog", { name: "Ask Studio", exact: true });
  const compact = page.getByRole("button", { name: "Open the conversation" });
  // From the column, and again from the bar after turning wider.
  for (const pixels of [390, 900, 390]) {
    await page.setViewportSize({ width: pixels, height: 844 });
    if (pixels === 390) {
      await expect(compact).toBeVisible();
      await expect(sheet).toBeHidden();
    } else
      await expect(
        bar(page).getByRole("log", { name: "Conversation" }),
      ).toBeVisible();
  }
});

test("the pin keeps focus only between the column and the bar @desktop", async ({
  page,
}) => {
  await openOrchard(page);
  await askButton(page).click();
  await pinButton(page).click();
  const playtest = page
    .getByRole("button", { name: "Playtest", exact: true })
    .first();

  await unpinButton(page).focus();
  await page.keyboard.press("p");
  await expect(column(page)).toBeHidden();
  await playtest.click();
  await expect(column(page)).toBeVisible();
  await expect(unpinButton(page)).not.toBeFocused();

  // A phone has no pin, and nothing waits for the next wide window.
  await unpinButton(page).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(column(page)).toBeHidden();
  await width(page, 1440);
  await expect(column(page)).toBeVisible();
  await expect(unpinButton(page)).not.toBeFocused();
});

test("a pin lasts until the page closes with storage blocked @desktop", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await openOrchard(page);
  await askButton(page).click();
  await pinButton(page).click();
  await expect(column(page)).toBeVisible();
  // Another game in the same page keeps it.
  await page.getByRole("button", { name: "Emotiona", exact: false }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(column(page)).toBeVisible();
});
