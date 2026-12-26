// Ask Studio with recorded replies. Studio offers it to root only, so these
// sign in as root. A server takes ten messages a minute from one account, so
// the tests that only need a wait or a failure answer the request themselves.

import { expect, test } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";
import {
  isPhoneViewport,
  openDraftMenu,
  saveDraft,
  undoDraft,
} from "./studio-panels";
import { launchWelcomeLiveTour } from "./tour-steps";

test.use({ storageState: { cookies: [], origins: [] } });

const step = "make 5 cherries pay 10x";
const changed = "Changed 5 × Cherry";

async function openOrchard(page: Page) {
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(askButton(page)).toBeVisible();
}

const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask Studio", exact: true });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Ask Studio", exact: true });
const field = (page: Page) =>
  bar(page).getByRole("textbox", { name: "Ask Studio" });

async function send(page: Page, message: string) {
  await field(page).fill(message);
  await field(page).press("Enter");
}

const cherryFive = (page: Page, pays: string) =>
  page.getByRole("button", {
    name: new RegExp(`^Cherry, 5 matches, ${pays}×`, "u"),
  });

async function openPaytable(page: Page) {
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
}

async function expectInside(inner: Locator, page: Page) {
  const box = (await inner.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Holds chat messages until released, then answers each as given. */
async function holdMessages(page: Page, answer: (route: Route) => unknown) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route("**/api/studio/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await gate;
    // The page may have given the request up by now.
    await Promise.resolve(answer(route)).catch(() => {});
  });
  return { release, sent: () => sent };
}

/** An award edit, which waits on a card while another edit is unapplied. */
const waitingCard = (route: Route) =>
  route.fulfill({
    json: {
      version: 1,
      status: "reply",
      source: "recorded",
      reply: JSON.stringify({
        reply: {
          kind: "edit",
          edits: [{ symbol: "s1", count: 5, award: "10", mode: null }],
        },
      }),
      model: null,
      cost: null,
    },
  });

const gameView = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name, exact: true });

/** Leaves a win rule changed and not yet applied. */
async function leaveEditUnapplied(page: Page) {
  await gameView(page, "Win rules").click();
  await page.getByLabel("Award resolution").selectOption("highest");
}

/** What the browser computes for one of Studio's colour tokens. */
const token = (page: Page, name: string) =>
  page.evaluate((property) => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.color = `var(${property})`;
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

const refuse = (error: string) => (route: Route) =>
  route.fulfill({
    status: 503,
    json: { version: 1, status: "error", error, resetsAt: null },
  });

test.describe("on a desktop", () => {
  // Wide enough for the inspector to sit beside the workspace.
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "The phone has its own tests.");
  });

  test("changes an award from the keyboard as one undo step, and keeps it through save and reopen", async ({
    page,
  }) => {
    await openOrchard(page);
    await openPaytable(page);
    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();
    await expectInside(bar(page), page);
    await page.keyboard.type(step);
    await page.keyboard.press("Enter");

    await expect(bar(page).getByText(`${changed}:`)).toBeVisible();
    await expect(
      bar(page).getByText("Natural RTP", { exact: false }).first(),
    ).toBeVisible();
    await expect(
      bar(page).getByText("The finished game is fitted to your 96% target.", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(bar(page).getByText(/is now locked/u)).toBeVisible();
    await expect(cherryFive(page, "10")).toBeVisible();

    // Esc closes the bar and returns to its button; `/` brings it back.
    await field(page).press("Escape");
    await expect(bar(page)).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();
    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();

    const undo = bar(page).getByRole("button", { name: "Undo" });
    await undo.press("Enter");
    await expect(cherryFive(page, "10")).toHaveCount(0);
    await bar(page).getByRole("button", { name: "Redo" }).press("Enter");
    await expect(cherryFive(page, "10")).toBeVisible();

    // One step: Studio's own Undo takes the whole change back.
    await undoDraft(page);
    await expect(cherryFive(page, "10")).toHaveCount(0);
    await expect(bar(page).getByText("Undone")).toBeVisible();
    await bar(page).getByRole("button", { name: "Redo" }).click();

    await bar(page)
      .getByRole("button", { name: "Conversation (1)" })
      .press("Enter");
    const collapse = bar(page).getByRole("button", { name: "Collapse" });
    await expect(collapse).toBeFocused();
    await expectInside(bar(page), page);
    await bar(page)
      .getByRole("button", { name: "Show in paytable" })
      .press("Enter");
    await expect(cherryFive(page, "10")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await field(page).press("Escape");
    await expect(field(page)).toBeFocused();
    await expect(collapse).toHaveCount(0);

    await saveDraft(page, "Chat orchard");
    await page.reload();
    await openPaytable(page);
    await expect(cherryFive(page, "10")).toBeVisible();
  });

  test("works at 1100px", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await openOrchard(page);
    await openPaytable(page);
    expect((await askButton(page).boundingBox())!.width).toBe(32);
    await askButton(page).click();
    await send(page, step);
    await expect(bar(page).getByText(`${changed}:`)).toBeVisible();
    await expect(cherryFive(page, "10")).toBeVisible();
    await expectInside(bar(page), page);
  });

  test("leaves a pending inspector edit alone and applies only when asked", async ({
    page,
  }) => {
    await openOrchard(page);
    await openPaytable(page);
    await page.getByRole("button", { name: /^Cherry, 4 matches/u }).click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("switch", { name: "Lock" }).click();
    await inspector.getByLabel("Award ×").fill("4");

    await askButton(page).click();
    await send(page, step);
    const proposal = bar(page).getByRole("article", { name: "Proposal" });
    await expect(proposal).toBeVisible();
    await expect(
      proposal.getByRole("button", { name: "Apply" }),
    ).toBeDisabled();
    await expect(cherryFive(page, "10")).toHaveCount(0);
    await expect(inspector.getByLabel("Award ×")).toHaveValue("4");

    await page
      .getByRole("group", { name: "Pending paytable award actions" })
      .getByRole("button", { name: "Discard" })
      .click();
    await proposal.getByRole("button", { name: "Apply" }).click();
    await expect(cherryFive(page, "10")).toBeVisible();
  });

  test("draws the pressed button and the Esc key as the mockup does", async ({
    page,
  }) => {
    await openOrchard(page);
    await askButton(page).click();
    await expect(askButton(page)).toHaveAttribute("aria-pressed", "true");
    await expect(askButton(page)).toHaveCSS(
      "background-color",
      await token(page, "--color-raised"),
    );
    await expect(askButton(page)).toHaveCSS(
      "color",
      await token(page, "--color-foreground"),
    );
    await expect(
      bar(page).getByRole("button", { name: "Close Ask Studio" }),
    ).toHaveCSS("height", "18px");
  });

  test("keeps the field focused when a waiting card opens the conversation", async ({
    page,
  }) => {
    await openOrchard(page);
    const held = await holdMessages(page, waitingCard);
    await leaveEditUnapplied(page);
    await askButton(page).click();
    await send(page, step);
    await page.keyboard.type("next");
    held.release();

    await expect(
      bar(page).getByRole("article", { name: "Proposal" }),
    ).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("next");
    await field(page).press("Escape");
    await expect(
      bar(page).getByRole("button", { name: "Collapse" }),
    ).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("next");
  });

  test("keeps the focus on the conversation when its Cancel button goes", async ({
    page,
  }) => {
    await openOrchard(page);
    const held = await holdMessages(page, waitingCard);
    await leaveEditUnapplied(page);
    await askButton(page).click();
    await send(page, step);
    await bar(page).getByRole("button", { name: "Cancel" }).focus();
    held.release();
    await expect(field(page)).toBeFocused();
  });

  test("leaves the focus alone elsewhere in Studio", async ({ page }) => {
    await openOrchard(page);
    await leaveEditUnapplied(page);
    const held = await holdMessages(page, waitingCard);
    await askButton(page).click();
    await send(page, step);
    const elsewhere = gameView(page, "Win rules");
    await elsewhere.focus();
    held.release();
    await expect(
      bar(page).getByRole("article", { name: "Proposal" }),
    ).toBeVisible();
    await expect(elsewhere).toBeFocused();
  });

  test("sends one message at a time, and Cancel gives it up", async ({
    page,
  }) => {
    await openOrchard(page);
    const held = await holdMessages(page, refuse("off"));
    await page.keyboard.press("/");
    await send(page, step);
    await expect(bar(page).getByText("Asking Studio…")).toBeVisible();
    await expect(bar(page).getByText(/^\d+s$/u)).toBeVisible();

    await send(page, "add sticky wilds");
    await expect(field(page)).toHaveValue("add sticky wilds");
    await expect(
      bar(page).getByRole("button", { name: "Send" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(held.sent()).toBe(1);

    await bar(page).getByRole("button", { name: "Cancel" }).click();
    await expect(bar(page).getByText("Asking Studio…")).toHaveCount(0);
    await expect(bar(page).getByText(/^Cancelled/u)).toBeVisible();
    held.release();
  });

  test("says when the PC is off", async ({ page }) => {
    await openOrchard(page);
    const held = await holdMessages(page, refuse("off"));
    held.release();
    await page.keyboard.press("/");
    await send(page, step);
    await expect(
      bar(page).getByText(
        "Your PC isn't reachable. Turn it on, or connect OpenRouter.",
      ),
    ).toBeVisible();
    await expect(
      bar(page).getByRole("button", { name: "Send again" }),
    ).toBeVisible();
  });

  test("ignores a reply that arrives after its game closed", async ({
    page,
  }) => {
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await openOrchard(page);
    const held = await holdMessages(page, (route) => route.continue());
    await page.keyboard.press("/");
    await send(page, step);
    await expect.poll(held.sent).toBe(1);

    await page.getByRole("button", { name: "Emotiona Studio home" }).click();
    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    const discard = page.getByRole("button", { name: "Discard and open" });
    if (await discard.isVisible()) await discard.click();
    await openPaytable(page);
    held.release();
    await expect(bar(page)).toHaveCount(0);
    await page.keyboard.press("/");
    await expect(field(page)).toHaveValue("");
    await expect(bar(page).getByRole("log")).toHaveCount(0);
    await expect(cherryFive(page, "10")).toHaveCount(0);
    expect(failures).toEqual([]);
  });

  test("leaves `/` to text fields, dialogs, the tour and Playtest", async ({
    page,
  }) => {
    await openOrchard(page);

    await page.getByRole("button", { name: "Symbols", exact: true }).click();
    await page
      .getByRole("group", { name: "Symbol library" })
      .getByRole("button", { name: "Cherry", exact: true })
      .click();
    await page
      .getByRole("complementary", { name: "Inspector" })
      .getByText("Symbol settings")
      .click();
    const name = page
      .getByRole("complementary", { name: "Inspector" })
      .getByLabel("Name", { exact: true });
    await name.fill("");
    await name.press("/");
    await expect(name).toHaveValue("/");
    await expect(bar(page)).toHaveCount(0);
    await name.fill("Cherry");
    await name.press("Enter");
    await name.blur();

    await page.keyboard.press("?");
    const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(help.getByText("Ask Studio")).toBeVisible();
    await page.keyboard.press("/");
    await page.keyboard.press("Escape");
    await expect(help).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);

    await page
      .locator(".studio-shell-top")
      .getByRole("button", { name: "Playtest" })
      .click();
    await expect(page.getByRole("button", { name: /^Spin ·/u })).toBeVisible();
    await page.keyboard.press("/");
    await expect(bar(page)).toHaveCount(0);
    await expect(askButton(page)).toHaveCount(0);

    await page.goto("/");
    await launchWelcomeLiveTour(page);
    await expect(page.locator('[data-tour-card="active"]')).toBeVisible();
    await page.keyboard.press("/");
    await expect(bar(page)).toHaveCount(0);
    await expect(askButton(page)).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, "The desktop has its own tests.");
  });

  test("keeps the unapplied edit's actions clear of the bar", async ({
    page,
  }) => {
    await openOrchard(page);
    await askButton(page).click();
    await page
      .getByRole("group", { name: "Game views" })
      .getByRole("button", { name: "Win rules", exact: true })
      .click();
    await page.getByLabel("Award resolution").selectOption("highest");
    const apply = page.getByRole("button", { name: "Apply win rules" });
    await expect(apply).toBeVisible();
    const action = (await apply.boundingBox())!;
    const card = (await bar(page).boundingBox())!;
    expect(card.y + card.height).toBeLessThanOrEqual(action.y);
  });

  test("keeps the sheet's header inside the screen", async ({ page }) => {
    await openOrchard(page);
    await askButton(page).click();
    await send(page, step);
    await bar(page)
      .getByRole("button", { name: "Open the conversation" })
      .click();
    const newChat = sheet(page).getByRole("button", { name: "New chat" });
    const collapse = sheet(page).getByRole("button", { name: "Collapse" });
    await expect(newChat).toHaveCSS("font-size", "13px");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 640 });
      await expectInside(collapse, page);
      expect(
        await sheet(page)
          .locator(".studio-chat-head")
          .evaluate((head) => head.scrollWidth - head.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });

  test("moves the focus into the sheet a waiting card opens", async ({
    page,
  }) => {
    await openOrchard(page);
    await leaveEditUnapplied(page);
    const held = await holdMessages(page, waitingCard);
    await askButton(page).click();
    await send(page, step);
    await page.keyboard.type("next");
    held.release();

    const composer = sheet(page).getByRole("textbox", {
      name: "Message Studio",
    });
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue("next");
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("next");
  });

  test("doesn't open the sheet over someone working elsewhere", async ({
    page,
  }) => {
    await openOrchard(page);
    await leaveEditUnapplied(page);
    const held = await holdMessages(page, waitingCard);
    await askButton(page).click();
    await send(page, step);
    const tab = gameView(page, "Win rules");
    await tab.focus();
    held.release();

    await expect(bar(page).getByText(/^Waiting:/u)).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    await expect(tab).toBeFocused();
  });

  test("changes an award from the bar and its sheet", async ({ page }) => {
    expect(isPhoneViewport(page)).toBe(true);
    await openOrchard(page);
    await openPaytable(page);
    await askButton(page).click();
    await expect(askButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(field(page)).toBeFocused();
    await expectInside(bar(page), page);
    await send(page, step);
    await expect(bar(page).getByText(`${changed}:`)).toBeVisible();
    await expect(cherryFive(page, "10")).toBeVisible();
    await expectInside(bar(page), page);

    await bar(page).getByRole("button", { name: "Undo" }).click();
    await expect(cherryFive(page, "10")).toHaveCount(0);
    await bar(page).getByRole("button", { name: "Redo" }).click();

    await bar(page)
      .getByRole("button", { name: "Open the conversation" })
      .click();
    await expect(
      sheet(page).getByRole("button", { name: "Collapse" }),
    ).toBeFocused();
    await expectInside(sheet(page), page);
    await expect(
      sheet(page).getByRole("article", { name: "Applied change" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(field(page)).toBeFocused();

    await bar(page).getByRole("button", { name: "Close Ask Studio" }).click();
    await expect(bar(page)).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();

    await askButton(page).click();
    await bar(page)
      .getByRole("button", { name: "Open the conversation" })
      .click();
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await openDraftMenu(page);
    await expect(page.getByRole("dialog")).toHaveCount(1);
  });
});
