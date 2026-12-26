// Every stage beside the pinned chat: nothing overlaps or scrolls sideways.

import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { askButton, openOrchard, pinButton, stage } from "./pinned-chat";
import { layoutFaults } from "./pinned-layout";
import { saveDraft } from "./studio-panels";

// A trace of a few hundred resizes costs more than the test, and each fault
// names itself.
test.use({ storageState: { cookies: [], origins: [] }, trace: "off" });

/** Collects what layoutFaults finds, at the size on screen. */
function checks(page: Page) {
  const settle = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
  const close = page
    .locator(".studio-preview-panel")
    .getByRole("button", { name: /^Close /u });
  const reopen = page.locator("[data-inspector-trigger]");
  const found: string[] = [];
  const inspect = async (where: string) => {
    await settle();
    for (const fault of await page.evaluate(layoutFaults, false))
      found.push(`${where}: ${fault}`);
  };
  const showInspector = async (show: boolean) => {
    if (show && (await reopen.isVisible())) await reopen.dispatchEvent("click");
    if (!show && (await close.isVisible())) await close.dispatchEvent("click");
  };
  /** The narrow column, with the inspector open and closed. */
  const inspectNarrow = async (where: string, widths = [1200]) => {
    for (const pixels of widths) {
      await page.setViewportSize({ height: 900, width: pixels });
      for (const inspector of [true, false]) {
        await showInspector(inspector);
        await inspect(`${where} ${pixels} inspector:${inspector}`);
      }
    }
    await page.setViewportSize({ height: 900, width: 1920 });
    await showInspector(true);
  };

  return { found, settle, inspect, showInspector, inspectNarrow };
}

test("every stage fits beside the pinned chat @desktop", async ({ page }) => {
  test.setTimeout(180_000);
  await openOrchard(page);
  await page.setViewportSize({ height: 900, width: 1920 });
  await askButton(page).click();
  await pinButton(page).click();

  const { found, settle, inspect, showInspector, inspectNarrow } = checks(page);

  await stage(page, "Generate").click();
  // A short search unlocks Analyze and Export.
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  await expect(
    page.getByText(/Budget reached|Search complete/u).first(),
  ).toBeVisible({ timeout: 60_000 });
  const run = page.locator("li[data-run-id] button").first();
  await run.click();
  // Opening it unlocks those stages, and leaving Generate first would not.
  await expect(run).toHaveAttribute("aria-pressed", "true");
  const kids = page.locator(".studio-shell-rail .studio-shell-kid");
  const views: [string, string | undefined][] = [];
  for (const name of [
    "Game",
    "Targets",
    "Optimize",
    "Generate",
    "Analyze",
    "Export",
  ]) {
    await stage(page, name).click();
    await expect(stage(page, name)).toHaveAttribute("aria-current", "page");
    const sections = await kids.allInnerTexts();
    if (!sections.length) views.push([name, undefined]);
    for (const section of sections)
      views.push([name, section.split("\n")[0]?.trim()]);
  }
  expect(views.length).toBeGreaterThan(20);

  for (const [name, section] of views) {
    // The rail lists a stage's sections from 1500px.
    await page.setViewportSize({ height: 900, width: 1920 });
    await stage(page, name).click();
    if (section) await kids.filter({ hasText: section }).first().click();
    await expect(page.locator(".ui-skeleton-bar:visible")).toHaveCount(0);
    // Widest first, so each view resizes once for each width.
    for (const pixels of [1920, 1500, 1320, 1200]) {
      await page.setViewportSize({ height: 900, width: pixels });
      for (const inspector of [true, false]) {
        await showInspector(inspector);
        // From 1500px the rail has both forms; below, only icons.
        for (const rail of pixels < 1500 ? ["held"] : ["open", "icons"]) {
          if (rail === "icons") await page.keyboard.press("[");
          await expect(page.locator(".studio-shell-rail.is-slim")).toHaveCount(
            rail === "open" ? 0 : 1,
          );
          await inspect(
            `${name} ${section ?? ""} ${pixels} inspector:${inspector} rail:${rail}`,
          );
          if (rail === "icons") await page.keyboard.press("[");
        }
      }
    }
  }
  // The paytable with a proposal drawn in it, old values beside new ones.
  await page.route("**/api/studio/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const edits = ["s1", "s2", "s3"].flatMap((symbol) =>
      [3, 4, 5].map((count) => ({
        symbol,
        count,
        award: `${count * 25}.5`,
        mode: null,
      })),
    );
    await route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({ reply: { kind: "edit", edits } }),
        model: null,
        cost: null,
      },
    });
  });
  await page.setViewportSize({ height: 900, width: 1920 });
  await stage(page, "Game").click();
  await kids.filter({ hasText: "Paytable" }).first().click();
  const chat = page.getByRole("complementary", { name: "Ask Studio, pinned" });
  await chat.getByRole("textbox").fill("raise the pays");
  await chat.getByRole("textbox").press("Enter");
  await chat.getByRole("button", { name: "Preview in paytable" }).click();
  await expect(page.getByRole("status", { name: "Preview" })).toBeVisible();
  await inspectNarrow("Paytable previewing", [1200, 1320, 1500]);
  // The proposal's card fits the column too.
  for (const pixels of [1200, 1320, 1500]) {
    await page.setViewportSize({ height: 900, width: pixels });
    await settle();
    for (const fault of await page.evaluate(layoutFaults, true))
      found.push(`Proposal card ${pixels}: ${fault}`);
  }

  // The narrow column still names its source in full beside New chat.
  await page.setViewportSize({ height: 900, width: 1200 });
  await expect(chat.getByRole("button", { name: "New chat" })).toBeVisible();
  const source = chat.getByText("Recorded replies");
  expect
    .soft(
      await source.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
  expect(found).toEqual([]);
});

test("Generate fits beside the pinned chat before and during a run @desktop", async ({
  page,
}) => {
  await openOrchard(page);
  await page.setViewportSize({ height: 900, width: 1920 });
  await askButton(page).click();
  await pinButton(page).click();
  const { found, inspectNarrow } = checks(page);

  await stage(page, "Generate").click();
  await inspectNarrow("before a search");
  // A budget long enough to still be running while it is looked at.
  await page
    .getByRole("group", { name: "Budget preset" })
    .getByRole("button", { name: "Exhaustive", exact: true })
    .click();
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  const end = page.getByRole("button", { name: "End search" });
  await expect(end).toBeVisible();
  await inspectNarrow("searching");
  await end.click();
  await expect(end).toBeHidden();
  expect(found).toEqual([]);
});

test("answers, choices, long runs and new games fit the pinned column @desktop", async ({
  page,
}) => {
  const { messages } = JSON.parse(
    readFileSync(
      new URL("../../api/src/chat/recorded.json", import.meta.url),
      "utf8",
    ),
  ) as { messages: { message: string; reply: unknown }[] };
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const sent = route.request().postDataJSON() as { message: string };
    const found = messages.find(({ message }) => message === sent.message);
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
  await openOrchard(page);
  await page.setViewportSize({ height: 900, width: 1920 });
  // Free Spins make the figures estimates, which adds a tag to the answer.
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  await askButton(page).click();
  await pinButton(page).click();

  const chat = page.getByRole("complementary", { name: "Ask Studio, pinned" });
  const { found, settle } = checks(page);
  for (const [message, shown] of [
    ["why is my hit rate so low?", "Where wins come from"],
    ["make cherries pay more", "Never mind"],
    ["generate 10,000 rounds", "Open Generate with 10,000 rounds"],
    [
      "design me a new game: high volatility, free spins, 8 symbols, 96% RTP",
      "Replace this game",
    ],
  ] as const) {
    await page.setViewportSize({ height: 900, width: 1920 });
    await chat.getByRole("textbox").fill(message);
    await chat.getByRole("textbox").press("Enter");
    await expect(chat.getByText(shown).first()).toBeVisible();
    for (const pixels of [1320, 1200]) {
      await page.setViewportSize({ height: 900, width: pixels });
      await settle();
      for (const fault of await page.evaluate(layoutFaults, true))
        found.push(`${message} ${pixels}: ${fault}`);
    }
  }
  expect(found).toEqual([]);
});

test("restored conversations fit and survive pinned startup @desktop", async ({
  page,
}) => {
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const { message } = route.request().postDataJSON() as { message: string };
    const exact = message === "make 5 cherries pay 10x";
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        model: null,
        cost: null,
        reply: JSON.stringify({
          reply: {
            kind: "edit",
            edits: [
              {
                symbol: exact ? "s1" : "s2",
                count: 5,
                award: exact ? "10" : "12",
                mode: null,
              },
            ],
          },
        }),
      },
    });
  });
  await openOrchard(page);
  await page.setViewportSize({ width: 1200, height: 900 });
  await saveDraft(page, "Pinned conversation");
  await askButton(page).click();
  await pinButton(page).click();
  const chat = page.getByRole("complementary", { name: "Ask Studio, pinned" });
  const composer = chat.getByRole("textbox");
  const proposal = chat.getByRole("article", { name: "Proposal" });
  const { settle } = checks(page);
  const fits = async () => {
    await settle();
    expect((await chat.boundingBox())?.width).toBe(320);
    expect(await page.evaluate(layoutFaults, true)).toEqual([]);
  };

  await composer.fill("raise the lemon prize");
  await composer.press("Enter");
  await expect(
    proposal.getByRole("button", { name: "Apply", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    proposal.getByRole("button", { name: "Apply", exact: true }),
  ).toBeVisible();
  await expect(
    chat.getByText("raise the lemon prize", { exact: true }),
  ).toBeAttached();
  await fits();

  const saved = page.waitForResponse(
    (response) =>
      response.ok() &&
      (response.request().postData()?.includes('"saveVersionedDraft"') ??
        false),
  );
  await composer.fill("make 5 cherries pay 10x");
  await composer.press("Enter");
  await saved;
  await page.reload();
  await expect(
    proposal.getByRole("button", { name: "Recalculate" }),
  ).toBeVisible();
  await expect(
    proposal.getByRole("columnheader", { name: "After Apply" }),
  ).toBeAttached();
  await expect(
    proposal.getByText("What would change:", { exact: false }),
  ).toBeAttached();
  await expect(
    proposal.getByRole("button", { name: "Preview in paytable" }),
  ).toBeDisabled();
  await expect(
    proposal.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await fits();

  await chat.getByRole("button", { name: "New chat" }).click();
  await expect(chat.getByRole("heading", { name: "New chat" })).toBeVisible();
  await fits();
});
