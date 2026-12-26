import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, startChatService } from "./chat-service";
import { mockOwnedGames } from "./home-games";
import { replyTo } from "./openrouter-stand-in";
import { saveDraft } from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const message =
  "a high volatility game with free spins, 8 symbols, 3 scatters trigger free spins, 96% RTP";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const prompt = (page: Page) => button(page, "Start from a prompt");
const field = (page: Page) =>
  page.getByRole("textbox", { name: /^(Ask|Message) Studio$/u });
const offer = (page: Page) =>
  page.getByRole("article", { name: "New game proposal" });
const home = (page: Page) => page.getByRole("heading", { name: "Your games" });

async function answer(page: Page, wait = Promise.resolve()) {
  const requests: unknown[] = [];
  await page.route("**/api/studio/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    requests.push(route.request().postDataJSON());
    await wait;
    await route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "openrouter",
        model: "test/home",
        cost: "0.001",
        reply: replyTo(message),
      },
    });
  });
  return requests;
}

async function start(page: Page, text = message) {
  await prompt(page).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill(text);
  await field(page).press("Enter");
}

async function created(page: Page, phone: boolean) {
  const thread = phone
    ? page.getByRole("dialog", { name: "Ask Studio" })
    : page.getByRole("complementary", { name: "Ask Studio, pinned" });
  await expect(thread.getByText(message, { exact: true })).toBeVisible();
  await expect(
    thread.getByText(
      "Created “High-volatility Free Spins” from this proposal, on Home.",
    ),
  ).toBeVisible();
  await expect(
    thread.getByRole("article", { name: "Game created" }),
  ).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  return thread;
}

for (const phone of [false, true]) {
  test.describe(
    phone ? "phone" : "desktop",
    { tag: phone ? "@phone" : "@desktop" },
    () => {
      test("the owner types a prompt, creates a game, then goes Back to Home", async ({
        page,
      }) => {
        await mockOwnedGames(page, []);
        const sent = await answer(page);
        await page.goto("/");
        await signIn(page, "studio-root");
        await expect(page.getByText(/No saved games yet/u)).toBeVisible();
        await expect(prompt(page)).toHaveClass(/button-secondary/u);
        await expect(
          page.locator(".studio-home-heading .button-primary"),
        ).toHaveText("New game");
        if (phone)
          await expect(prompt(page)).toHaveCSS("grid-column", "1 / -1");
        const first = "a calm game with free spins";
        await start(page, first);
        await expect(offer(page)).toBeVisible();
        // Discard steps back to the bar, with the field ready for another try.
        await button(page, "Discard").click();
        await expect(button(page, "Collapse")).toHaveCount(0);
        await expect(field(page)).toBeFocused();
        await field(page).fill(message);
        await field(page).press("Enter");
        await button(page, "Create game").click();
        const thread = await created(page, phone);
        await expect(
          thread.getByText("OpenRouter charged $0.001 for this reply."),
        ).toHaveCount(2);
        expect(sent).toMatchObject([
          {
            message: first,
            source: null,
            game: null,
            history: [],
            retry: null,
          },
          { message, source: null, game: null, retry: null },
        ]);
        await page.goBack();
        await expect(home(page)).toBeVisible();
        await expect(prompt(page)).toHaveAttribute("aria-expanded", "false");
        await prompt(page).click();
        await expect(offer(page)).toHaveCount(0);
        expect(sent).toHaveLength(2);
      });

      test("an offered member connects and starts a game from Home", async ({
        page,
      }) => {
        const service = await startChatService(
          "home-root",
          ["home-member"],
          () => ({
            EMOTIONA_CHAT_ACCESS: "everyone",
          }),
        );
        try {
          const sent = await answer(page);
          await page.goto(service.studio);
          await signIn(page, "home-member");
          await prompt(page).click();
          const connect = button(page, "Connect OpenRouter");
          await expect(connect).toBeFocused();
          const opened = page.context().waitForEvent("page");
          await connect.click();
          const tab = await opened;
          await tab.getByRole("link", { name: "Approve" }).click();
          await tab.getByRole("heading", { level: 1 }).waitFor();
          await tab.close();
          await expect(field(page)).toBeFocused();
          await field(page).fill(message);
          await field(page).press("Enter");
          // The chat's own small button, not Home's larger one.
          await expect(button(page, "Create game")).toHaveCSS(
            "padding",
            "0px 10px",
          );
          await button(page, "Create game").click();
          await created(page, phone);
          expect(sent).toMatchObject([
            { message, source: "openrouter", game: null },
          ]);
        } finally {
          await service.stop();
        }
      });
    },
  );
}

test.describe("Home availability and navigation", { tag: "@desktop" }, () => {
  test("the creation card fits, opens Optimize, and survives saving with a changed target", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await answer(page);
    await page.goto("/");
    await signIn(page, "studio-root");
    await start(page);
    await button(page, "Create game").click();
    const column = await created(page, false);
    const receipt = column.getByRole("article", { name: "Game created" });
    await expect(column).toHaveCSS("width", "320px");
    await expect(
      receipt.getByRole("columnheader", { name: "Now" }),
    ).toBeVisible();
    await expect(
      receipt.getByRole("columnheader", { name: "Target" }),
    ).toBeVisible();
    expect(
      await column.evaluate((element) => element.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1100, height: 900 });
    await button(page, "Collapse").click();
    const compact = page.getByRole("article", { name: "Game created" });
    await expect(
      compact.getByText("Created “High-volatility Free Spins”"),
    ).toBeVisible();
    await compact
      .getByRole("button", { name: "Run Optimize until 96%" })
      .click();
    await expect(
      page.getByRole("radio", { name: /Until target/u }),
    ).toBeChecked();
    await expect(page.getByRole("button", { name: /Stop/u })).toHaveCount(0);

    await page.setViewportSize({ width: 1200, height: 900 });
    await button(page, "Targets").click();
    await page
      .getByRole("group", { name: "Target RTP presets" })
      .getByRole("button", { name: "94%" })
      .click();
    await expect(receipt).toBeVisible();
    await expect(button(page, "Run Optimize until 96%")).toHaveCount(0);
    await saveDraft(page, "Home creation receipt");
    await page.reload();
    await expect(receipt).toBeVisible();
    await expect(button(page, "Run Optimize until 96%")).toHaveCount(0);
  });

  test("a member denied chat keeps Home without loading the panel", async ({
    page,
  }) => {
    const check = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/studio/chat",
    );
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script")
        scripts.push(new URL(request.url()).pathname);
    });
    await page.goto("/");
    await signIn(page, "studio-member");
    expect(await (await check).json()).toMatchObject({ offered: false });
    await expect(home(page)).toBeVisible();
    await expect(prompt(page)).toHaveCount(0);
    await page.keyboard.press("/");
    await expect(field(page)).toHaveCount(0);
    expect(
      scripts.filter((path) => /\/(?:dock|validate)-/u.test(path)),
    ).toEqual([]);
  });

  test("the prompt stays available with a populated or failed game list", async ({
    page,
  }) => {
    await mockOwnedGames(page, [
      {
        gameId: "11111111-1111-4111-8111-111111111111",
        owner: "studio-root",
        title: "Existing draft",
        access: "owner",
        visibility: "private",
        visibilityRevision: 1,
        contentRevision: 1,
        createdAt: 1766000000,
        savedAt: 1766000100,
        archivedAt: null,
        hasStudioDraft: true,
      },
    ]);
    await page.goto("/");
    await signIn(page, "studio-root");
    await expect(
      page.getByText("Existing draft", { exact: true }),
    ).toBeVisible();
    await expect(prompt(page)).toBeVisible();
    const failed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/games" &&
        response.status() === 503,
    );
    await page.route("**/api/games", (route) => route.fulfill({ status: 503 }));
    await page.reload();
    await failed;
    await prompt(page).click();
    await expect(field(page)).toBeVisible();
  });

  test("leaving Home drops its late reply and replacing an unsaved draft asks first", async ({
    page,
  }) => {
    let deliver = () => {};
    const delayed = new Promise<void>((resolve) => {
      deliver = resolve;
    });
    const sent = await answer(page, delayed);
    await page.goto("/");
    await signIn(page, "studio-root");
    await start(page);
    await expect(page.getByText("Asking Studio…")).toBeVisible();
    await expect.poll(() => sent.length).toBe(1);
    await button(page, "Start 5×3 Lines").click();
    deliver();
    await button(page, "Ask Studio").click();
    await expect(field(page)).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
    await button(page, "Close Ask Studio").click();
    await button(page, "Features").click();
    await button(page, "Enable Free Spins").click();
    // The second Back returns to Home with the edited draft still in this tab.
    await page.goBack();
    await page.goBack();
    const reopen = button(page, "Reopen draft");
    await expect(reopen).toBeVisible();
    const boxes = await Promise.all([
      reopen.boundingBox(),
      prompt(page).boundingBox(),
      button(page, "New game").boundingBox(),
    ]);
    expect(boxes.map((box) => box?.x)).toEqual(
      boxes.map((box) => box?.x).sort((a, b) => (a ?? 0) - (b ?? 0)),
    );
    await start(page);
    await button(page, "Create game").click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toContainText(
      "Opening another game clears unsaved changes",
    );
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect(offer(page)).toBeVisible();
    await button(page, "Create game").click();
    await confirmation
      .getByRole("button", { name: "Discard and open" })
      .click();
    await created(page, false);
    expect(sent).toHaveLength(2);
  });
});
