// Connecting OpenRouter from Ask Studio, choosing who answers, and what a failed
// message offers. A stand-in plays OpenRouter and the owner's worker. Each test
// has its own account, because a server takes ten messages a minute from one.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, startChatService } from "./chat-service";
import type { ChatService } from "./chat-service";
import { KEY } from "./openrouter-stand-in";
import { undoDraft } from "./studio-panels";

const ROOT = "chat-root";
const members = [
  "refused",
  "closed-tab",
  "blocked-tab",
  "blocked-storage",
  "expired",
  "private",
  "no-free",
  "no-credit",
  "free-default",
  "limit",
  "free-by-name",
  "older-cards",
  "models",
  "slow",
  "waiting",
  "phone",
] as const;
type Member = (typeof members)[number];

const exact = "make 5 cherries pay 10x";
const terra = "openai/gpt-6.1-terra";
const defaultNote =
  "The default model is paid from your own OpenRouter credit, about a tenth of a cent a message; free models are in the menu.";
const freeNotice = "Free models may log what you send or train on it.";

let service: ChatService;

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeAll(async () => {
  service = await startChatService(ROOT, members, ({ origin }) => ({
    EMOTIONA_CHAT_ACCESS: "everyone",
    EMOTIONA_CHAT_WORKER_URL: origin,
    EMOTIONA_CHAT_WORKER_SECRET: "a-secret-for-the-browser-tests-only",
  }));
});

test.afterAll(() => service.stop());

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Ask Studio", exact: true });
const field = (page: Page) =>
  page.getByRole("textbox", { name: /^(Ask|Message) Studio$/u });
const badge = (page: Page) =>
  page.getByRole("button", { name: /^Model source/u });
const menu = (page: Page) => page.getByRole("menu", { name: "Model source" });
const card = (page: Page, name: string) =>
  page.getByRole("article", { name, exact: true });
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search models" });

/** A new game, not saved, with the chat open. */
async function openChat(page: Page, user: Member | typeof ROOT) {
  await page.goto(`${service.studio}/sign-in`);
  await signIn(page, user);
  await button(page, /Start 5×3 Lines/u).click();
  await button(page, "Ask Studio").click();
}

/** Without them, few other volatilities are within this game's reach. */
async function enableFreeSpins(page: Page) {
  await button(page, "Close Ask Studio").last().click();
  await button(page, "Features").click();
  await button(page, "Enable Free Spins").click();
  await button(page, "Paytable").click();
}

/** Presses Connect and returns the tab that opened, at the sign-in page. */
async function openSignIn(page: Page, by = button(page, "Connect OpenRouter")) {
  const opened = page.context().waitForEvent("page");
  await by.click();
  const tab = await opened;
  await tab.waitForURL(`${service.standIn.origin}/**`);
  return tab;
}

async function finish(tab: Page, press: "Approve" | "Deny") {
  await tab.getByRole("link", { name: press }).click();
  await tab.getByRole("heading", { level: 1 }).waitFor();
  await tab.close();
}

async function connect(page: Page) {
  await finish(await openSignIn(page), "Approve");
  await expect(field(page)).toBeVisible();
}

async function send(page: Page, message: string) {
  await field(page).fill(message);
  await field(page).press("Enter");
}

/** Picks a free model by name from the menu. */
async function chooseFree(page: Page) {
  await badge(page).click();
  await menu(page).getByRole("menuitemradio", { name: /^Free/u }).click();
  await search(page).fill("intellect");
  await button(page, /^Prime Intellect: INTELLECT-4/u).click();
  await expect(badge(page)).toHaveText("OpenRouter · free model");
}

/** The model the account chose, or null when it never did. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const response = await fetch("/api/studio/chat/openrouter/settings");
    return ((await response.json()) as { model: string | null }).model;
  });

const asked = () => service.standIn.asked.length;

test.describe("on a desktop", { tag: "@desktop" }, () => {
  // The daily limit's time is read in this zone.
  test.use({
    viewport: { width: 1440, height: 900 },
    timezoneId: "Asia/Tokyo",
  });

  test("says so after a refusal, then connects without touching the unsaved game", async ({
    page,
  }) => {
    const console: string[] = [];
    page.on("console", (message) => console.push(message.text()));
    const addresses: string[] = [];
    page.context().on("request", (request) => addresses.push(request.url()));
    await openChat(page, "refused");
    await enableFreeSpins(page);
    const paytable = page.getByRole("table", { name: "Paytable" });
    const before = await paytable.innerText();
    const loaded = await page.evaluate(() => performance.timeOrigin);

    await page.keyboard.press("/");
    await expect(bar(page).getByText(defaultNote)).toBeVisible();
    await expect(bar(page).getByText(freeNotice)).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    await expect(button(page, "Connect OpenRouter")).toBeFocused();
    const refusing = await openSignIn(page);
    await expect(
      page.getByRole("heading", { name: "Finishing sign-in…" }),
    ).toBeVisible();
    await expect(button(page, "Cancel")).toBeFocused();
    await finish(refusing, "Deny");
    await expect(
      page.getByText(
        "Not connected. OpenRouter came back without an approval.",
      ),
    ).toBeVisible();

    const tab = await openSignIn(page);
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
    await finish(tab, "Approve");
    const note = page.getByText(
      "Connected to OpenRouter on the default paid model.",
    );
    // No free model can answer until one is picked.
    await expect(note).not.toContainText(freeNotice);
    await expect(field(page)).toBeFocused();
    await expect(badge(page)).toHaveText("OpenRouter · paid model");

    // The same page, the same game, still unsaved and still undoable.
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(loaded);
    expect(await paytable.innerText()).toBe(before);
    await expect(page.getByText("Draft · not saved")).toBeVisible();
    await button(page, "Features").click();
    await expect(button(page, "Enable Free Spins")).toHaveCount(0);
    await undoDraft(page);
    await expect(button(page, "Enable Free Spins")).toBeVisible();

    // Neither the key, the code nor the sign-in address is kept or written down.
    const codes = addresses.flatMap(
      (address) => /[?&]code=([^&]+)/u.exec(address)?.[1] ?? [],
    );
    expect(codes.length).toBeGreaterThan(0);
    const kept = JSON.stringify([
      await page.context().storageState({ indexedDB: true }),
      await page.evaluate(() => ({ ...sessionStorage })),
      await page.content(),
      console,
      service.log(),
    ]);
    for (const secret of [KEY, `${service.standIn.origin}/auth`, ...codes])
      expect(kept).not.toContain(secret);
  });

  test("goes on after the sign-in tab was closed", async ({ page }) => {
    await openChat(page, "closed-tab");
    await (await openSignIn(page)).close();
    await expect(page.getByText("If you closed it, cancel")).toBeVisible();
    // A reload keeps waiting, because the service knows about the attempt.
    await page.reload();
    await button(page, "Ask Studio").click();
    await button(page, "Cancel").click();
    await expect(button(page, "Connect OpenRouter")).toBeFocused();
    await connect(page);
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
  });

  test("gives a link when the browser blocks the new tab", async ({ page }) => {
    await page.addInitScript(() => {
      window.open = () => null;
    });
    await openChat(page, "blocked-tab");
    await button(page, "Connect OpenRouter").click();
    await expect(
      page.getByText("Your browser blocked the new tab."),
    ).toBeVisible();
    const link = page.getByRole("link", { name: "Open OpenRouter" });
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const opened = page.context().waitForEvent("page");
    await link.click();
    await finish(await opened, "Approve");
    await expect(field(page)).toBeVisible();
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
  });

  test("connects and answers when the browser blocks storage", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage", "indexedDB"])
        Object.defineProperty(window, name, {
          get() {
            throw new DOMException("Blocked", "SecurityError");
          },
        });
    });
    await openChat(page, "blocked-storage");
    await connect(page);
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
  });

  test("asks to connect again when the key expired", async ({ page }) => {
    await openChat(page, "expired");
    await connect(page);
    const before = asked();
    await send(page, "try: expired key");
    const failed = card(page, "OpenRouter no longer accepts your key");
    await expect(failed).toContainText("Nothing changed.");
    await expect(
      failed.getByRole("button", { name: "Send again" }),
    ).toHaveCount(0);
    expect(asked()).toBe(before + 1);

    await failed.getByRole("button", { name: "Connect again" }).click();
    await finish(await openSignIn(page), "Approve");
    await expect(
      failed.getByRole("button", { name: "Send again" }),
    ).toBeVisible();
    // Connecting sends nothing by itself.
    expect(asked()).toBe(before + 1);
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
  });

  test("keeps “Private models only” on when no provider qualifies", async ({
    page,
  }) => {
    await openChat(page, "private");
    await connect(page);
    await badge(page).click();
    await expect(menu(page).getByText(freeNotice)).toBeVisible();
    // Under the header, at the chat's own edge, as the mockup has it.
    const [list, chat] = await Promise.all(
      [menu(page), bar(page)].map((part) => part.boundingBox()),
    );
    expect(chat!.x + chat!.width - list!.x - list!.width).toBeLessThan(12);
    expect(list!.y - chat!.y).toBeGreaterThan(40);
    expect(list!.y - chat!.y).toBeLessThan(56);
    const only = menu(page).getByRole("menuitemcheckbox", {
      name: /^Private models only/u,
    });
    await only.click();
    await expect(only).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    await expect(badge(page)).toBeFocused();

    // The default model is asked for a private provider, and no other model when
    // there is none.
    const first = asked();
    const failed = card(
      page,
      "No private provider will answer with this model",
    );
    await send(page, "add sticky wilds");
    await expect(
      page.getByText("OpenRouter charged $0.0011 for this reply."),
    ).toBeVisible();
    await send(page, "try: no private provider");
    await expect(failed).toContainText("is on and stays on");
    const terraPrivately = { model: terra, private: true };
    expect(service.standIn.asked.slice(first)).toEqual([
      terraPrivately,
      terraPrivately,
    ]);
    await button(page, "New chat").click();
    await chooseFree(page);

    const before = asked();
    await send(page, exact);
    await expect(failed).toContainText("is on and stays on");
    expect(service.standIn.asked.slice(before)).toEqual([
      expect.objectContaining({ private: true }),
    ]);

    await failed.getByRole("button", { name: "Choose another model" }).click();
    await page.getByRole("radio", { name: "Paid" }).click();
    await search(page).fill("birch craft base");
    await button(page, /^Birch: Craft 3\.1 Base/u).click();
    await failed.getByRole("button", { name: "Send again" }).click();
    await expect(card(page, "Applied change")).toBeVisible();
    expect(service.standIn.asked.slice(before + 1)).toEqual([
      { model: "birch/craft-3.1-base", private: true },
    ]);
  });

  test("offers a paid model when no free one can answer", async ({ page }) => {
    await openChat(page, "no-free");
    await connect(page);
    await page.route("**/api/studio/chat", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 503,
            json: {
              version: 1,
              status: "error",
              error: "no-free-model",
              resetsAt: null,
            },
          })
        : route.fallback(),
    );
    await send(page, exact);
    await card(page, "No free model can answer right now")
      .getByRole("button", { name: "Use a paid model" })
      .click();
    await expect(search(page)).toBeFocused();
    await expect(badge(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    // Leaving the list changes nothing.
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
  });

  test("leads to the free models when there is no credit", async ({ page }) => {
    await openChat(page, "no-credit");
    await connect(page);
    const before = asked();
    await send(page, "try: no credit");
    const failed = card(page, "There is no OpenRouter credit left for this");
    await expect(failed).toContainText("use a free model");
    expect(service.standIn.asked.slice(before)).toEqual([
      { model: terra, private: false },
    ]);

    await failed.getByRole("button", { name: "Use a free model" }).click();
    await expect(page.getByRole("radio", { name: "Free" })).toBeChecked();
    await expect(page.getByText(freeNotice)).toBeVisible();
    const models = page.getByRole("list", { name: "Models" });
    await expect(models.getByRole("button", { pressed: true })).toHaveCount(0);
    await models.getByRole("button").first().click();
    await expect(badge(page)).toHaveText("OpenRouter · free model");
    // Picking one sends nothing by itself.
    expect(asked()).toBe(before + 1);
    await failed.getByRole("button", { name: "Send again" }).click();
    await expect.poll(asked).toBe(before + 2);
    await expect(failed).toHaveCount(1);
  });

  test("lets a free model stand in for the default, and keeps it only once picked", async ({
    page,
  }) => {
    const models = "**/openrouter/models";
    const withoutTerra = () =>
      page.route(models, async (route) => {
        const response = await route.fetch();
        const offer = (await response.json()) as {
          defaultModel: string;
          models: { id: string; free: boolean }[];
        };
        offer.models = offer.models.filter(({ id }) => id !== terra);
        offer.defaultModel = offer.models.find(({ free }) => free)!.id;
        await route.fulfill({ response, json: offer });
      });
    const free = menu(page).getByRole("menuitemradio", { name: /^Free/u });
    const paid = menu(page).getByRole("menuitemradio", { name: /^Paid/u });
    await withoutTerra();
    await openChat(page, "free-default");
    await expect(
      bar(page).getByText("The default model is free now."),
    ).toBeVisible();
    await expect(bar(page).getByText(defaultNote)).toHaveCount(0);
    await connect(page);
    await expect(
      page.getByText("Connected to OpenRouter on a free model."),
    ).toContainText(freeNotice);
    await expect(badge(page)).toHaveText("OpenRouter · free model");

    // The default is back, and this person never chose: the menu says so.
    await page.unroute(models);
    await badge(page).click();
    await expect(paid).toBeChecked();
    await expect(paid).toContainText("OpenAI: GPT-6.1 Terra, the default");
    await page.keyboard.press("Escape");
    await expect(badge(page)).toHaveText("OpenRouter · paid model");

    await withoutTerra();
    await badge(page).click();
    await expect(free).toBeChecked();
    await expect(free).toContainText("(free), the default for now");
    await free.click();
    const first = page
      .getByRole("list", { name: "Models" })
      .getByRole("button")
      .first();
    await expect(first).toContainText("INTELLECT-4 (free)");
    await expect(first).toContainText("The default for now.");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    // Picked by name, it stays when the paid default is back.
    await first.click();
    await expect(badge(page)).toHaveText("OpenRouter · free model");
    await page.unroute(models);
    await badge(page).click();
    await expect(paid).toContainText("Choose one from the list");
    await expect(free).toBeChecked();
    await expect(free).not.toContainText("default");
    expect(await stored(page)).toBe("prime-intellect/intellect-4:free");
  });

  test("goes from the daily limit to a paid model the person picks", async ({
    page,
  }) => {
    await openChat(page, "limit");
    await connect(page);
    await chooseFree(page);
    const before = asked();
    await send(page, "try: daily limit");
    const failed = card(
      page,
      "The free model's daily request limit is reached",
    );
    // Midnight UTC, on this browser's clock.
    await expect(failed).toContainText(/reset at 9:00\sAM GMT\+9, in about/u);
    await expect(field(page)).toHaveAttribute(
      "placeholder",
      /^Free limit reached · resets at 9:00\sAM GMT\+9$/u,
    );
    expect(asked()).toBe(before + 1);

    await failed.getByRole("button", { name: "Use a paid model" }).click();
    const models = page.getByRole("list", { name: "Models" });
    await expect(models.getByRole("button").first()).toBeVisible();
    await expect(models.getByRole("button", { pressed: true })).toHaveCount(0);
    await search(page).fill("harbor nano fir");
    const row = models.getByRole("button");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("out per million tokens");
    await expect(row).toContainText(/about \$0\.\d+ a message/u);
    await row.click();
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
    expect(asked()).toBe(before + 1);

    await failed.getByRole("button", { name: "Send again" }).click();
    await expect(
      page.getByText("OpenRouter charged $0.0031 for this reply."),
    ).toBeVisible();
    await badge(page).click();
    await expect(
      menu(page).getByText("This conversation cost $0.0031 so far."),
    ).toBeVisible();
    await expect(
      menu(page).getByRole("menuitemradio", { name: /^Paid model/u }),
    ).toBeChecked();
    await page.keyboard.press("Escape");
    await chooseFree(page);
  });

  test("opens the paid models for “paid”, also after a free one was picked", async ({
    page,
  }) => {
    await openChat(page, "free-by-name");
    await connect(page);
    await chooseFree(page);

    async function expectPaidList() {
      await expect(page.getByRole("radio", { name: "Paid" })).toBeChecked();
      const models = page.getByRole("list", { name: "Models" });
      await expect(
        models.getByText("out per million tokens").first(),
      ).toBeVisible();
      await expect(models.getByRole("button", { pressed: true })).toHaveCount(
        0,
      );
      await page.keyboard.press("Escape");
    }
    await send(page, "try: daily limit");
    await button(page, "Use a paid model").click();
    await expectPaidList();
    await badge(page).click();
    await menu(page).getByRole("menuitemradio", { name: /^Paid/u }).click();
    await expectPaidList();

    // Another model starts from the kind that was picked.
    await send(page, "try: busy");
    await button(page, "Choose another model").click();
    await expect(page.getByRole("radio", { name: "Free" })).toBeChecked();
  });

  test("searches a long list from the keyboard", async ({ page }) => {
    await openChat(page, "models");
    await connect(page);
    await badge(page).click();
    await expect(menu(page).getByRole("menuitemradio").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(search(page)).toBeFocused();
    await expect(search(page)).toHaveAttribute(
      "placeholder",
      /^Search 2\d\d models$/u,
    );
    // The default comes first, with its price and the tick.
    const models = page.getByRole("list", { name: "Models" });
    const first = models.getByRole("button").first();
    await expect(first).toHaveAccessibleName(
      /^OpenAI: GPT-6\.1 Terra The default\. \$0\.20 in, \$0\.80 out per million tokens about \$0\.\d+ a message$/u,
    );
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(models.getByText("OpenAI: GPT-6.1 Terra")).toHaveCount(1);
    await page.keyboard.type("no such model");
    await expect(page.getByText("No model matches.")).toBeVisible();
    await search(page).fill("fir prism");
    await expect(models.getByRole("listitem")).toHaveCount(7);
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
    await expect(field(page)).toBeFocused();
    // It is the account's choice, so it is there after a reload.
    await page.reload();
    await button(page, "Ask Studio").click();
    await badge(page).click();
    const chosen = menu(page).getByRole("menuitemradio", { name: /^Paid/u });
    await expect(chosen).toContainText("Fir: Prism");
    await chosen.click();
    await first.click();
    await badge(page).click();
    await expect(chosen).toContainText("OpenAI: GPT-6.1 Terra");
    // A choice like any other, so nothing stands in for it if it goes.
    await expect(chosen).not.toContainText("the default");
    expect(await stored(page)).toBe(terra);
  });

  test("disconnects during a reply, which stops it", async ({ page }) => {
    await openChat(page, "slow");
    await connect(page);
    await send(page, "try: slow");
    await expect.poll(service.standIn.held).toBe(1);
    await badge(page).click();
    await menu(page)
      .getByRole("menuitem", { name: "Disconnect OpenRouter" })
      .click();
    await expect(
      page.getByText("Stopped, because you disconnected OpenRouter."),
    ).toBeVisible();
    await expect.poll(service.standIn.held).toBe(0);
    await expect(
      page.getByRole("link", { name: "Delete it at OpenRouter" }),
    ).toHaveAttribute("href", "https://openrouter.ai/keys");
    // A new message needs a connection.
    await expect(field(page)).toHaveCount(0);
    await expect(button(page, "Connect OpenRouter")).toBeFocused();
    await connect(page);
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
  });

  test("leaves older failures alone until it is connected again", async ({
    page,
  }) => {
    await openChat(page, "older-cards");
    await connect(page);
    await chooseFree(page);
    for (const message of ["daily limit", "busy", "negative balance"])
      await send(page, `try: ${message}`);
    await expect(
      card(page, "There is no OpenRouter credit left for this"),
    ).toBeVisible();
    await page.route("**/api/studio/chat", (route) =>
      route.request().method() === "POST" ? route.abort() : route.fallback(),
    );
    await send(page, exact);
    await expect(page.getByText("couldn't reach the server")).toBeVisible();
    await page.unroute("**/api/studio/chat");
    const again = button(page, "Send again");
    await expect(again).toHaveCount(3);
    await expect(button(page, "Use a paid model")).toBeVisible();

    await badge(page).click();
    await menu(page)
      .getByRole("menuitem", { name: "Disconnect OpenRouter" })
      .click();
    await expect(button(page, "Connect OpenRouter")).toBeFocused();
    await expect(again).toHaveCount(0);
    await expect(button(page, "Use a paid model")).toHaveCount(0);
    await expect(button(page, "Choose another model")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Open OpenRouter" }),
    ).toBeVisible();

    // The conversation comes back, not the list of models.
    await connect(page);
    await expect(search(page)).toHaveCount(0);
    await expect(again).toHaveCount(4);
  });

  test("keeps a waiting proposal usable after a disconnect", async ({
    page,
  }) => {
    await openChat(page, "waiting");
    await enableFreeSpins(page);
    await button(page, "Ask Studio").click();
    await connect(page);
    await send(page, "bring it back to 96% and make it more volatile");
    const apply = button(page, "Apply");
    await expect(apply).toBeEnabled();
    await badge(page).click();
    await menu(page)
      .getByRole("menuitem", { name: "Disconnect OpenRouter" })
      .click();
    await expect(button(page, "Connect OpenRouter")).toBeVisible();
    await expect(apply).toBeEnabled();

    // An edit leaves the proposal behind, and Studio computes it again.
    await button(page, "Close Ask Studio").click();
    await button(page, /^Bell, 5 matches,/u).click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("switch", { name: "Lock" }).click();
    await inspector.getByLabel("Award ×").fill("7");
    await page
      .getByRole("group", { name: "Pending paytable award actions" })
      .getByRole("button", { name: "Apply" })
      .click();
    await button(page, "Ask Studio").click();
    await button(page, "Recalculate").click();
    await apply.click();
    await button(page, "Apply anyway").click();
    await expect(card(page, "Applied proposal")).toBeVisible();
  });

  test("lets the owner choose who answers, and never chooses for them", async ({
    page,
  }) => {
    await openChat(page, ROOT);
    await expect(badge(page)).toHaveText("Your subscription");
    const before = asked();
    await send(page, "try: used up");
    const failed = card(
      page,
      "Your subscription allowance is used up. Connect OpenRouter to keep going.",
    );
    await expect(failed).toBeVisible();
    await expect(badge(page)).toHaveText("Your subscription");
    expect(asked()).toBe(before);

    await failed.getByRole("button", { name: "Connect OpenRouter" }).click();
    await connect(page);
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
    await expect(
      page.getByText("OpenRouter charged $0.0011 for this reply."),
    ).toBeVisible();
    expect(service.standIn.asked.slice(before)).toEqual([
      { model: terra, private: false },
    ]);

    await page.reload();
    await button(page, "Ask Studio").click();
    await expect(badge(page)).toHaveText("OpenRouter · paid model");
    await badge(page).click();
    await menu(page)
      .getByRole("menuitemradio", { name: "Your subscription" })
      .click();
    await expect(badge(page)).toHaveText("Your subscription");
    await send(page, exact);
    await expect(bar(page).getByText("Changed 5 × Cherry:")).toBeVisible();
    expect(asked()).toBe(before + 1);
  });
});

test.describe("on a phone", { tag: "@phone" }, () => {
  /** Nothing is cut off or wider than the screen. */
  async function expectFits(page: Page, part = sheet(page)) {
    const view = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = await part.boundingBox();
        return (
          box !== null &&
          box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= view.width &&
          box.y + box.height <= view.height
        );
      })
      .toBe(true);
    expect(
      await part.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  }

  test("connects, picks a paid model and disconnects in the sheet", async ({
    page,
  }) => {
    await openChat(page, "phone");
    await expectFits(page);
    await connect(page);
    await expect(badge(page)).toHaveAccessibleName(/OpenRouter · paid model/u);
    await expect(badge(page).getByText("paid model")).toBeVisible();
    const head = sheet(page).locator(".studio-chat-head");
    await expectFits(page, head);

    await badge(page).click();
    await expectFits(page, menu(page));
    await menu(page).getByRole("menuitemradio", { name: /^Paid/u }).click();
    await expectFits(page);
    await expectFits(page, sheet(page).locator(".studio-chat-models-top"));
    await search(page).fill("birch craft base");
    await button(page, /^Birch: Craft 3\.1 Base/u).click();
    await send(page, exact);
    await expect(card(page, "Applied change")).toBeVisible();
    await expectFits(page, head);

    await badge(page).click();
    await menu(page)
      .getByRole("menuitem", { name: "Disconnect OpenRouter" })
      .click();
    await expect(button(page, "Connect OpenRouter")).toBeInViewport();
    await button(page, "Not now").click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(button(page, "Ask Studio")).toBeFocused();
  });
});
