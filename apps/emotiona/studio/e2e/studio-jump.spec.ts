import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  closeDraftMenu,
  closePhonePanelSheet,
  isPhoneViewport,
  openAccountMenu,
  openDraftMenu,
  openStage,
  playtestTrigger,
  utilityPanel,
} from "./studio-panels";

async function openGame(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await expect(page).toHaveURL(/studio-preview=targets/u);
}

const jump = (page: Page) => page.getByRole("button", { name: "Jump to" });
const palette = (page: Page) => page.getByRole("dialog", { name: "Jump to" });
const search = (page: Page) => palette(page).getByRole("combobox");

async function choose(page: Page, query: string, option: RegExp) {
  if (isPhoneViewport(page)) await jump(page).tap();
  else await jump(page).click();
  await search(page).fill(query);
  const result = palette(page).getByRole("option", { name: option });
  if (isPhoneViewport(page)) await result.tap();
  else await result.click();
}

test("focuses same-stage destinations after the palette closes", async ({
  page,
}) => {
  await openGame(page);
  await choose(page, "game overview", /^Game › Overview$/u);
  const shuffle = page.getByRole("button", {
    name: isPhoneViewport(page) ? "Shuffle" : "Shuffle grid",
    exact: true,
  });
  const source = await shuffle.elementHandle();
  await shuffle.focus();
  await page.keyboard.press("Control+k");
  await search(page).fill("game reels");
  await search(page).press("Enter");
  await expect(
    page.locator(".studio-shell-shead").getByRole("heading", { name: "Reels" }),
  ).toBeFocused();
  expect(await source?.evaluate((element) => element.isConnected)).toBe(false);
  await source?.dispose();

  if (!isPhoneViewport(page)) {
    await openStage(page, "Targets");
    await page.getByRole("tab", { name: "Preview" }).click();
    await page.keyboard.press("Control+k");
    await search(page).fill("diamond");
    await search(page).press("Enter");
  } else {
    await choose(page, "diamond", /^Diamond$/u);
  }
  const inspector = utilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name: "Diamond" }),
  ).toBeVisible();
  await expect(inspector.getByRole("tab", { name: "Inspector" })).toBeFocused();
  if (isPhoneViewport(page)) {
    await closePhonePanelSheet(page);
    await expect(jump(page)).toBeFocused();
  }
});

test("keeps Playtest Space inactive in both shortcut dialogs", async ({
  page,
}) => {
  await openGame(page);
  await expect(playtestTrigger(page)).toBeEnabled();
  const spin = page.getByRole("button", { name: /Spin · 1×/u });
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(spin).toBeHidden();
  await page.keyboard.press("p");
  await expect(spin).toBeEnabled();
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/studio/playtest/natural") requests.push(path);
  });

  await page.keyboard.press("?");
  await help.getByText("Change stage", { exact: true }).click();
  await expect(help).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeFocused();
  await palette(page).getByText("Go to", { exact: true }).click();
  await expect(palette(page)).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  expect(requests).toHaveLength(0);

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
  await page.keyboard.press("Space");
  await expect(page.getByText(/Spin #1 settled/u)).toBeVisible();
  expect(requests).toHaveLength(1);

  // Changing breakpoints disconnects the button that opened the palette.
  const source = await jump(page).elementHandle();
  await jump(page).click();
  await expect(search(page)).toBeFocused();
  await page.setViewportSize(
    isPhoneViewport(page)
      ? { width: 1280, height: 800 }
      : { width: 390, height: 844 },
  );
  await expect
    .poll(() => source?.evaluate((button) => button.isConnected))
    .toBe(false);
  await source?.dispose();
  await page.keyboard.press("Escape");
  await expect(playtestTrigger(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(spin).toBeHidden();
  await expect(page.locator('[data-tour="targets-mix"]')).toBeVisible();
});

test("finds sections, locked results, symbols, and current stage actions", async ({
  page,
}) => {
  await openGame(page);
  await jump(page).focus();
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeFocused();
  await search(page).fill("export");
  await expect(
    palette(page).getByRole("option", { name: "Export", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await search(page).press("ArrowDown");
  await expect(
    palette(page).getByRole("option", { name: "Export › Readiness" }),
  ).toHaveAttribute("aria-selected", "true");
  await search(page).press("ArrowDown");
  const locked = palette(page).getByRole("option", {
    name: /Export › Package/u,
  });
  await expect(locked).toHaveAttribute("aria-disabled", "true");
  await expect(locked).toHaveAttribute("aria-selected", "true");
  await expect(locked).toContainText("Generate or select a result first");
  await search(page).press("Enter");
  await expect(palette(page)).toBeVisible();
  await search(page).fill("no matching destination");
  await expect(palette(page).getByRole("status")).toHaveText("No matches");
  await page.keyboard.press("Escape");
  await expect(jump(page)).toBeFocused();

  // A stage's lock still allows navigation to an open section in that stage.
  await choose(page, "analyze compare", /Analyze › Compare runs/u);
  await expect(
    page.getByRole("heading", { name: "Compare runs", exact: true }).first(),
  ).toBeVisible();
  await choose(page, "diamond", /^Diamond$/u);
  const inspector = utilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name: "Diamond" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  await jump(page).click();
  await search(page).fill("continue targets");
  const action = palette(page).getByRole("option", {
    name: /Continue to Targets/u,
  });
  await expect(action).toHaveAttribute("aria-selected", "true");
  await search(page).press("Enter");
  await expect(page).toHaveURL(/studio-preview=targets/u);
  await expect(palette(page)).toBeHidden();

  const account = await openAccountMenu(page);
  await account.getByRole("button", { name: "Your account" }).click();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
  await jump(page).focus();
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeFocused();
  await search(page).fill("game paylines");
  await search(page).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Paylines", exact: true }).first(),
  ).toBeVisible();
});

test("uses all stage keys, the rail and inspector keys, and shortcut help", async ({
  page,
}) => {
  await openGame(page);
  await page.keyboard.press("1");
  await expect(page).toHaveURL(/studio-preview=targets/u);
  for (const [index, stage] of [
    "game",
    "targets",
    "optimize",
    "generate",
    "analyze",
    "export",
  ].entries()) {
    await page.keyboard.press("g");
    await page.keyboard.press(String(index + 1));
    await expect(page).toHaveURL(new RegExp(`studio-preview=${stage}`, "u"));
  }
  await expect(
    page.getByText(
      "Select a retained Generation run to review its export evidence.",
    ),
  ).toBeVisible();
  await page.keyboard.press("[");
  if (isPhoneViewport(page)) {
    await expect(
      page.getByRole("navigation", { name: "Studio stages" }),
    ).toBeVisible();
  } else {
    const expand = page.getByRole("button", { name: "Expand rail" });
    await expect(expand).toBeVisible();
    await page.keyboard.press("[");
    await expect(
      page.getByRole("button", { name: "Collapse rail" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close Export settings" }).click();
  }

  await page.keyboard.press("]");
  const inspector = utilityPanel(page, "Export settings");
  await expect(inspector).toBeVisible();
  if (isPhoneViewport(page)) {
    await page.keyboard.press("]");
    await expect(inspector).toBeVisible();
    await closePhonePanelSheet(page);
  } else {
    await page.keyboard.press("]");
    await expect(inspector).toBeHidden();
  }
  await jump(page).focus();
  await page.keyboard.press("?");
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts.getByText("Change stage")).toBeVisible();
  await expect(shortcuts.getByText("Ctrl Shift Z")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(jump(page)).toBeFocused();
});

test("guards shortcuts in fields, during composition, and behind overlays, then saves an undoable edit", async ({
  page,
}) => {
  await openGame(page);
  await choose(page, "diamond", /^Diamond$/u);
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings", { exact: true }).click();
  const name = inspector.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Demo jewel");
  await name.press("End");
  await page.keyboard.press("g");
  await page.keyboard.press("2");
  await page.keyboard.press("[");
  await page.keyboard.press("]");
  await page.keyboard.press("?");
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+s");
  await expect(name).toHaveValue("Demo jewelg2[]?");
  await expect(page).toHaveURL(/studio-preview=game/u);
  await expect(palette(page)).toBeHidden();
  await name.fill("Demo jewel");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await expect(
    inspector.getByRole("heading", { name: "Demo jewel" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  await openDraftMenu(page);
  await page.keyboard.press("g");
  await page.keyboard.press("2");
  await page.keyboard.press("?");
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+z");
  await expect(page).toHaveURL(/studio-preview=game/u);
  await expect(palette(page)).toBeHidden();
  await expect(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
  ).toBeHidden();
  await closeDraftMenu(page);

  await jump(page).focus();
  await jump(page).dispatchEvent("keydown", {
    key: "k",
    ctrlKey: true,
    isComposing: true,
  });
  await expect(palette(page)).toBeHidden();
  await page.keyboard.press("Control+z");
  await jump(page).click();
  await search(page).fill("diamond");
  await expect(
    palette(page).getByRole("option", { name: "Diamond", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+z");
  await jump(page).click();
  await search(page).fill("demo jewel");
  await expect(
    palette(page).getByRole("option", { name: "Demo jewel", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await choose(page, "demo jewel", /^Demo jewel$/u);
  await expect(
    inspector.getByRole("heading", { name: "Demo jewel" }),
  ).toBeVisible();
});

for (const width of [1440, 390])
  test(`one Back undoes a jump across stages at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const jumpTo = async (query: string) => {
      await page.keyboard.press("Control+k");
      await search(page).fill(query);
      await search(page).press("Enter");
    };
    const title = (name: string) =>
      page.getByRole("heading", { level: 1, name, exact: true });
    await openGame(page);
    await jumpTo("game reels");
    await expect(title("Reels")).toBeFocused();
    await expect(page).toHaveURL(/studio-preview=game&studio-section=reels$/u);
    await jumpTo("par sheet");
    await expect(title("PAR sheet")).toBeFocused();
    await expect(page).toHaveURL(
      /studio-preview=export&studio-section=par-sheet$/u,
    );

    await page.goBack();
    await expect(title("Reels")).toBeFocused();
    await expect(page).toHaveURL(/studio-preview=game&studio-section=reels$/u);
    await page.goBack();
    await expect(title("Payout mix")).toBeFocused();
    await expect(page).toHaveURL(/studio-preview=targets$/u);
    await page.goForward();
    await page.goForward();
    await expect(title("PAR sheet")).toBeFocused();
  });
