import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { exportDefinition } from "../src/library/imports";
import { orchardLines } from "../src/model/lines-starter";
import {
  clickStudioHome,
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  saveDraft,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

const overview = (page: Page) =>
  page.getByRole("heading", { name: "Game overview", exact: true });
const home = (page: Page) =>
  page.getByRole("heading", { name: "Your games", exact: true });
const payoutMix = (page: Page) =>
  page.getByRole("heading", { name: "Payout mix", exact: true });
const symbol = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name, exact: true });

function gameOperation(request: { postDataJSON: () => unknown }) {
  const body = request.postDataJSON() as {
    operation?: { type?: string; gameId?: string };
  } | null;
  return body?.operation;
}

/** Leaves edits to a saved game unsaved, as a dropped connection would. */
async function refuseSaves(page: Page) {
  await page.route("**/api/games", async (route) => {
    const post = route.request().method() === "POST";
    if (post && gameOperation(route.request())?.type === "saveVersionedDraft")
      await route.abort();
    else await route.fallback();
  });
}

/** The games the page asked the server to open. */
function draftReads(page: Page) {
  const reads: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "POST" ||
      new URL(request.url()).pathname !== "/api/games"
    )
      return;
    const operation = gameOperation(request);
    if (operation?.type === "versionedDraft")
      reads.push(operation.gameId ?? "");
  });
  return reads;
}

async function openSymbols(page: Page) {
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Symbols", exact: true })
    .click();
}

async function typeSymbolName(page: Page, from: string, to: string) {
  await openSymbols(page);
  await symbol(page, from).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByLabel("Name", { exact: true }).fill(to);
  return inspector;
}

async function renameSymbol(page: Page, from: string, to: string) {
  const inspector = await typeSymbolName(page, from, to);
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await closePhonePanelSheet(page);
  await expect(symbol(page, to)).toBeVisible();
}

async function startLines(page: Page) {
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(overview(page)).toBeVisible();
}

const title = () => `History ${randomUUID().slice(0, 8)}`;

async function expectNoGameInAddress(page: Page) {
  await expect
    .poll(() => {
      const { searchParams } = new URL(page.url());
      return ["studio-preview", "studio-section", "studio-draft"].filter(
        (name) => searchParams.has(name),
      );
    })
    .toEqual([]);
}

/** Holding the Back or Forward button picks an entry without the ones between. */
const travel = (page: Page, steps: number) =>
  page.evaluate((steps) => window.history.go(steps), steps);

const reopen = (page: Page) =>
  page.getByRole("button", { name: "Reopen draft" }).click();

for (const second of [false, true])
  test(`Back to an entry from before a reload keeps the open game’s edits${second ? " after another game" : ""}`, async ({
    page,
  }) => {
    await page.goto("/");
    if (second) {
      await startLines(page);
      await saveDraft(page, title());
      await openStage(page, "Targets");
      await clickStudioHome(page);
    }
    await startLines(page);
    await saveDraft(page, title());
    await openStage(page, "Targets");
    await openStage(page, "Game");
    await page.reload();
    await expect(overview(page)).toBeVisible();
    await refuseSaves(page);
    await renameSymbol(page, "Diamond", "Kept Diamond");
    const reads = draftReads(page);

    await page.goBack();
    await expect(overview(page)).toBeVisible();
    await page.goBack();
    await expect(payoutMix(page)).toBeVisible();
    await expect(page).toHaveURL(
      /studio-draft=.*studio-preview=targets|studio-preview=targets.*studio-draft=/u,
    );
    if (second) {
      // Its first section, Home, then the other game.
      await travel(page, -3);
      await expect(home(page)).toBeVisible();
      await expectNoGameInAddress(page);
      await travel(page, 3);
      await expect(payoutMix(page)).toBeVisible();
    }
    await travel(page, 2);
    await expect(symbol(page, "Kept Diamond")).toBeVisible();
    await undoDraft(page);
    await expect(symbol(page, "Diamond")).toBeVisible();
    expect(reads).toEqual([]);
  });

test("Back to an archived or inaccessible game explains it on Home", async ({
  page,
}) => {
  const name = title();
  await page.goto("/");
  await startLines(page);
  await saveDraft(page, name);
  await openStage(page, "Targets");
  const link = new URL(page.url());
  const gameId = link.searchParams.get("studio-draft") ?? "";
  await clickStudioHome(page);
  await expect(home(page)).toBeVisible();
  const archived = await page.evaluate(
    async (operation) => {
      const { context } = (await (await fetch("/api/games")).json()) as {
        context: string;
      };
      const response = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, context, operation }),
      });
      return response.status;
    },
    { type: "setArchived", gameId, operationId: randomUUID(), archived: true },
  );
  expect(archived).toBe(200);

  await page.goBack();
  const card = page.getByRole("region", { name: "Archived saved game" });
  await expect(card).toContainText(name);
  await expect(home(page)).toBeVisible();

  // An entry for a game this account can't open.
  link.searchParams.set("studio-draft", randomUUID());
  await page.evaluate((url) => {
    window.history.pushState(null, "", url);
    window.history.pushState(null, "", "/");
  }, link.href);
  await page.goBack();
  await expect(
    page.getByText("This Lines draft is unavailable for the current account."),
  ).toBeVisible();
  await expect(home(page)).toBeVisible();
});

test("Back to another game’s entry shows Home and keeps the open draft", async ({
  page,
}) => {
  await page.goto("/");
  await startLines(page);
  await saveDraft(page, title());
  await openStage(page, "Targets");
  await clickStudioHome(page);
  await startLines(page);
  await renameSymbol(page, "Diamond", "Second Diamond");
  const reads = draftReads(page);

  await test.step("one entry at a time", async () => {
    await page.goBack();
    await expect(overview(page)).toBeVisible();
    await page.goBack();
    await expect(home(page)).toBeVisible();
    await page.goBack();
    await expect(home(page)).toBeVisible();
    await expectNoGameInAddress(page);
    await page.goForward();
    await expectNoGameInAddress(page);
    await page.goForward();
    await expect(overview(page)).toBeVisible();
    await page.goForward();
    await expect(symbol(page, "Second Diamond")).toBeVisible();
  });
  expect(reads).toEqual([]);
});

test("a jump back to another game’s entry keeps the open draft", async ({
  page,
}) => {
  await page.goto("/");
  await startLines(page);
  await saveDraft(page, title());
  await openStage(page, "Targets");
  await clickStudioHome(page);
  await startLines(page);
  await renameSymbol(page, "Diamond", "Second Diamond");
  const reads = draftReads(page);

  await travel(page, -3);
  await expect(home(page)).toBeVisible();
  await expectNoGameInAddress(page);
  await travel(page, 3);
  await expect(symbol(page, "Second Diamond")).toBeVisible();
  expect(reads).toEqual([]);
});

test("choosing the open game on Home returns to its edits, also offline", async ({
  page,
  context,
}) => {
  const name = title();
  await page.goto("/");
  await startLines(page);
  await saveDraft(page, name);
  await refuseSaves(page);
  await renameSymbol(page, "Diamond", "Returned Diamond");
  const reads = draftReads(page);

  for (const offline of [false, true]) {
    // Reopening adds the Symbols entry straight after Home.
    await travel(page, offline ? -1 : -2);
    await expect(home(page)).toBeVisible();
    await expectNoGameInAddress(page);
    const open = page.getByRole("button", { name: `Open ${name}` });
    await expect(open).toBeEnabled();
    await context.setOffline(offline);
    await open.click();
    await expect(symbol(page, "Returned Diamond")).toBeVisible();
    await context.setOffline(false);
  }
  await undoDraft(page);
  await expect(symbol(page, "Diamond")).toBeVisible();
  expect(reads).toEqual([]);
});

test("Reopen draft returns to an unsaved draft’s edits, also offline", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await startLines(page);
  await renameSymbol(page, "Diamond", "Unsaved Diamond");
  await travel(page, -2);
  await expect(home(page)).toBeVisible();
  await context.setOffline(true);
  await reopen(page);
  await expect(symbol(page, "Unsaved Diamond")).toBeVisible();
  await undoDraft(page);
  await expect(symbol(page, "Diamond")).toBeVisible();
  await context.setOffline(false);
});

test("Home asks before another choice replaces unsaved edits", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const name = title();
  await page.goto("/");
  await startLines(page);
  await saveDraft(page, name);
  await clickStudioHome(page);
  await startLines(page);
  await renameSymbol(page, "Diamond", "Asked Diamond");
  await travel(page, -2);
  await expect(home(page)).toBeVisible();

  const library = page.getByRole("region", { name: "Library controls" });
  await page.getByText("Personal library", { exact: true }).click();
  await page.getByText("Import definition or table", { exact: true }).click();
  await library.getByLabel("Import text").fill(exportDefinition(orchardLines));
  await library.getByRole("button", { name: "Preview import" }).click();
  await library.getByLabel("New draft name").fill(`${name} import`);

  const newGame = page.getByRole("button", { name: "New game" });
  const choices: [string, Locator, () => Promise<void>][] = [
    [
      "another game",
      page.getByRole("button", { name: `Open ${name}`, exact: true }),
      async () => {},
    ],
    [
      "a template",
      page.getByRole("button", { name: "Start Pocket Lines", exact: true }),
      async () => {},
    ],
    [
      "New game",
      newGame,
      () => page.getByRole("button", { name: "Create draft" }).click(),
    ],
    [
      "a Personal library copy",
      library.getByRole("button", { name: "Create imported draft" }),
      async () => {},
    ],
  ];
  const ask = page.getByRole("alertdialog", {
    name: "Discard session-only changes?",
  });
  for (const [label, used, finish] of choices) {
    await test.step(`${label}: Cancel and Escape`, async () => {
      await used.click();
      await finish();
      await expect(ask).toHaveAccessibleDescription(
        "Opening another game clears unsaved changes in this tab.",
      );
      await ask.getByRole("button", { name: "Cancel" }).click();
      await expect(ask).toHaveCount(0);
      await expect(used).toBeFocused();
      await used.click();
      await finish();
      await expect(ask).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(ask).toHaveCount(0);
      await expect(used).toBeFocused();
      await expect(home(page)).toBeVisible();
    });
  }
  await expect(
    page.getByRole("button", { name: `Open ${name} import`, exact: true }),
  ).toBeVisible();
  await reopen(page);
  await expect(symbol(page, "Asked Diamond")).toBeVisible();

  await page.goBack();
  await choices[0]![1].click();
  await ask.getByRole("button", { name: "Discard and open" }).click();
  await expect(overview(page)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await openSymbols(page);
  await expect(symbol(page, "Diamond")).toBeVisible();
  await expect(page).toHaveURL(/studio-draft=/u);
});

test("Home opens another choice at once without edits", async ({ page }) => {
  await page.goto("/");
  await startLines(page);
  await page.goBack();
  await page.getByRole("button", { name: "Start Pocket Lines" }).click();
  await expect(overview(page)).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("Home asks before another choice replaces an unapplied edit", async ({
  page,
}) => {
  await page.goto("/");
  await startLines(page);
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Win rules", exact: true })
    .click();
  // This setting is on the page itself, so the phone sheet doesn't hold Back.
  const resolution = page.getByLabel("Award resolution");
  await expect(resolution).not.toHaveValue("highest");
  await resolution.selectOption("highest");
  const pending = page.getByRole("button", { name: "Apply win rules" });
  await expect(pending).toBeVisible();
  await travel(page, -2);
  await expect(home(page)).toBeVisible();
  await page.getByRole("button", { name: "Start Pocket Lines" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toHaveAccessibleName("Discard session-only changes?");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await reopen(page);
  await expect(resolution).toHaveValue("highest");
  await expect(pending).toBeVisible();
  await page.goBack();
  await page.getByRole("button", { name: "Start Pocket Lines" }).click();
  await ask.getByRole("button", { name: "Discard and open" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(pending).toHaveCount(0);
});

test("Back keeps a name typed in the Inspector", async ({ page }) => {
  await page.goto("/");
  await startLines(page);
  const inspector = await typeSymbolName(page, "Diamond", "Typed name");
  const name = inspector.getByLabel("Name", { exact: true });
  const gameUrl = page.url();
  // Wait for the event, as Studio returns to the edit's entry right away.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        window.history.back();
      }),
  );
  await expect(page).toHaveURL(gameUrl);
  if (isPhoneViewport(page)) {
    await expect(name).toBeFocused();
  } else {
    await expect(
      page.getByText(/^Apply or discard the unapplied .+ edit first\.$/u),
    ).toBeVisible();
    await travel(page, -2);
    await expect(home(page)).toBeVisible();
    await reopen(page);
  }
  await expect(name).toHaveValue("Typed name");
});

test("a slower game doesn’t replace the template chosen after it", async ({
  page,
}) => {
  await page.goto("/");
  await startLines(page);
  const name = title();
  await saveDraft(page, name);
  await clickStudioHome(page);
  await startLines(page);
  await renameSymbol(page, "Diamond", "Kept Diamond");
  await travel(page, -2);
  await expect(home(page)).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/games", async (route) => {
    const post = route.request().method() === "POST";
    if (post && gameOperation(route.request())?.type === "versionedDraft")
      await held;
    await route.fallback();
  });
  const dropped = page.waitForEvent(
    "requestfailed",
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/games" &&
      gameOperation(request)?.type === "versionedDraft",
  );
  await page.getByRole("button", { name: `Open ${name}`, exact: true }).click();
  await page.getByRole("button", { name: "Start Pocket Lines" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toBeVisible();
  // The second choice ends the first one's request, so the list is free again.
  await dropped;
  await expect(page.locator(`button[aria-label="Open ${name}"]`)).toBeEnabled();
  release();
  await ask.getByRole("button", { name: "Discard and open" }).click();
  await expect(overview(page)).toBeVisible();
  await expect(page).not.toHaveURL(/studio-draft=/u);
});

test("signing out from Home or its account page asks about a hidden draft", async ({
  page,
}) => {
  const signOuts: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/logout"))
      signOuts.push(request.url());
  });
  await page.goto("/");
  await startLines(page);
  await renameSymbol(page, "Diamond", "Kept Diamond");
  await travel(page, -2);
  await expect(home(page)).toBeVisible();
  const ask = page.getByRole("alertdialog");
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await signOut.click();
  await expect(ask).toHaveAccessibleDescription(
    "Signing out clears unsaved changes in this tab.",
  );
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(signOut).toBeFocused();

  await page.getByRole("button", { name: "Your account" }).click();
  // The page takes focus once it has loaded.
  await expect(
    page.getByRole("heading", { name: "Change password" }),
  ).toBeVisible();
  const bar = page.locator(".studio-account-shell header").first();
  await expect(bar.getByText("Draft · not saved")).toHaveCount(0);
  await expect(bar.getByRole("button", { name: /Jump/u })).toHaveCount(0);
  const menu = bar.getByRole("button", { name: /^Account menu/u });
  await menu.click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(menu).toBeFocused();
  await page.getByRole("button", { name: "Back to Studio" }).first().click();
  await expect(home(page)).toBeVisible();
  await reopen(page);
  await openSymbols(page);
  await expect(symbol(page, "Kept Diamond")).toBeVisible();
  expect(signOuts).toEqual([]);
});
