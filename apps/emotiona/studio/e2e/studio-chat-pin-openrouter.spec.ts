// Connecting OpenRouter and choosing a model inside the pinned column. A
// stand-in plays OpenRouter and the owner's worker.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, startChatService } from "./chat-service";
import type { ChatService } from "./chat-service";
import { layoutFaults } from "./pinned-layout";

// Root has two sources, so the menu is at its longest.
const ROOT = "pin-root";
let service: ChatService;

test.use({
  storageState: { cookies: [], origins: [] },
  viewport: { width: 1440, height: 900 },
});

test.beforeAll(async () => {
  service = await startChatService(ROOT, [], ({ origin }) => ({
    EMOTIONA_CHAT_WORKER_URL: origin,
    EMOTIONA_CHAT_WORKER_SECRET: "a-secret-for-the-browser-tests-only",
  }));
});

test.afterAll(() => service.stop());

const column = (page: Page) =>
  page.getByRole("complementary", { name: "Ask Studio, pinned" });
const field = (page: Page) =>
  column(page).getByRole("textbox", { name: "Message Studio" });
const connect = (page: Page) =>
  column(page).getByRole("button", { name: "Connect OpenRouter" });
const badge = (page: Page) =>
  page.getByRole("button", { name: /^Model source/u });
const menu = (page: Page) => page.getByRole("menu", { name: "Model source" });

const widths = [1500, 1320, 1200];

/** What is wrong in the column at each width, and in its head's one row. */
async function faults(page: Page, where: string) {
  const found: string[] = [];
  for (const pixels of widths) {
    await page.setViewportSize({ width: pixels, height: 900 });
    for (const fault of await page.evaluate(layoutFaults, true))
      found.push(`${where} ${pixels}: ${fault}`);
    const rows = await column(page).evaluate((element) => {
      const head = element.querySelector(".studio-chat-head");
      if (!head) return 0;
      const middles = [...head.children]
        .map((child) => child.getBoundingClientRect())
        .filter((box) => box.width > 1)
        .map((box) => box.top + box.height / 2);
      return Math.max(...middles) - Math.min(...middles) > 8 ? 2 : 1;
    });
    if (rows > 1) found.push(`${where} ${pixels}: the head wraps`);
    // A price beside the name would squeeze it onto several lines.
    const beside = await column(page).evaluate((element) =>
      [...element.querySelectorAll(".studio-chat-price")]
        .slice(0, 1)
        .some(
          (price) =>
            price.getBoundingClientRect().top <
            (price.previousElementSibling?.getBoundingClientRect().bottom ??
              0) -
              1,
        ),
    );
    if (beside) found.push(`${where} ${pixels}: the price is beside the name`);
  }
  return found;
}

test("OpenRouter fits and works in the pinned column @desktop", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("emotiona:studio-chat-pinned", "1"),
  );
  await page.goto(`${service.studio}/sign-in`);
  await signIn(page, ROOT);
  await page.getByRole("button", { name: /Start 5×3 Lines/u }).click();
  const found: string[] = [];

  // The subscription answers until another source is chosen.
  await expect(column(page)).toBeVisible();
  await field(page).fill("make 5 cherries pay 10x");
  await field(page).press("Enter");
  await expect(
    column(page).getByRole("button", { name: "New chat" }),
  ).toBeVisible();
  found.push(...(await faults(page, "subscription")));
  await badge(page).click();
  await menu(page)
    .getByRole("menuitemradio", { name: /^OpenRouter/u })
    .click();
  await expect(connect(page)).toBeVisible();
  await expect(field(page)).toHaveCount(0);

  // A column that comes back with its game takes no focus.
  await page.reload();
  await expect(connect(page)).toBeVisible();
  await expect(connect(page)).not.toBeFocused();
  // Nor does one that opens with a new game.
  await page.getByRole("button", { name: "Emotiona", exact: false }).click();
  await page.getByRole("button", { name: /Start 5×3 Lines/u }).click();
  await expect(connect(page)).toBeVisible();
  await expect(connect(page)).not.toBeFocused();
  // `/` reaches the panel, and Escape leaves the column for the workspace.
  const game = page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Game", exact: true });
  await game.focus();
  await page.keyboard.press("/");
  await expect(connect(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(game).toBeFocused();
  await expect(connect(page)).toBeVisible();
  await page.keyboard.press("/");
  await expect(connect(page)).toBeFocused();
  found.push(...(await faults(page, "connect")));

  const opened = page.context().waitForEvent("page");
  await connect(page).click();
  const tab = await opened;
  await tab.waitForURL(`${service.standIn.origin}/**`);
  await expect(
    column(page).getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  found.push(...(await faults(page, "waiting")));
  await tab.getByRole("link", { name: "Approve" }).click();
  await tab.getByRole("heading", { level: 1 }).waitFor();
  await tab.close();
  await expect(field(page)).toBeVisible();
  await expect(badge(page)).toHaveText("OpenRouter · paid model");

  // A reply with its cost, then the head with New chat beside the badge.
  await field(page).fill("make 5 cherries pay 10x");
  await field(page).press("Enter");
  await expect(column(page).getByText(/OpenRouter charged/u)).toBeVisible();
  found.push(...(await faults(page, "paid reply")));
  for (const pixels of widths) {
    await page.setViewportSize({ width: pixels, height: 640 });
    await badge(page).click();
    const box = await menu(page).boundingBox();
    const chat = await column(page).boundingBox();
    if (!box || !chat) throw new Error("no menu or column");
    if (box.x < chat.x || box.x + box.width > pixels)
      found.push(`menu ${pixels}: outside the column`);
    if (box.y < 0 || box.y + box.height > 640)
      found.push(`menu ${pixels}: outside the window`);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
    await expect(column(page)).toBeVisible();
  }

  await badge(page).click();
  await menu(page).getByRole("menuitemradio", { name: /^Free/u }).click();
  await expect(column(page).getByRole("searchbox")).toBeFocused();
  found.push(...(await faults(page, "free models")));
  // Escape leaves the list for the conversation, as in the bar.
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeFocused();
  await badge(page).click();
  await menu(page).getByRole("menuitemradio", { name: /^Paid/u }).click();
  await expect(column(page).getByRole("searchbox")).toBeVisible();
  found.push(...(await faults(page, "paid models")));
  await column(page).getByRole("radio", { name: "Free", exact: true }).click();
  await column(page).getByRole("searchbox").fill("intellect");
  await column(page)
    .getByRole("button", { name: /^Prime Intellect: INTELLECT-4/u })
    .click();
  await expect(badge(page)).toHaveText("OpenRouter · free model");

  await field(page).fill("try: daily limit");
  await field(page).press("Enter");
  await expect(
    column(page).getByText("daily request limit is reached"),
  ).toBeVisible();
  found.push(...(await faults(page, "daily limit")));

  expect(found).toEqual([]);
});
