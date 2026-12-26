import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { sessionDraftTest as test } from "./session-draft-reads";
import {
  clickStudioHome,
  closePhonePanelSheet,
  isPhoneViewport,
  openUtilityPanel,
  undoDraft,
  utilityPanel,
  expectSingleMode,
  openPayAdvanced,
  openRulesGrid,
} from "./studio-panels";
import { expectNoPageScroll, rect } from "./wide-layout";

async function openSymbols(page: Page, starter = "Start 5×3 Lines") {
  await page.goto("/?studio-preview=paytable");
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: starter }).click();
  await expect(page).toHaveURL(/studio-preview=game$/u);
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Symbols", exact: true })
    .click();
}

test("opens Symbols, follows Diamond's references and undoes inspector changes", async ({
  page,
}) => {
  await openSymbols(page);
  await expect(
    page.getByRole("button", { name: "Targets", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Export", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Reels", exact: true }),
  ).toBeEnabled();
  const phone = isPhoneViewport(page);
  const library = page.getByRole("group", { name: "Symbol library" });
  const diamond = library.getByRole("button", { name: "Diamond", exact: true });
  await diamond.focus();
  // The row draws the focus ring, so the button draws none of its own.
  await expect(diamond).toHaveCSS("outline-style", "none");
  await diamond.press("Enter");
  const inspector = utilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name: "Diamond", exact: true }),
  ).toBeVisible();
  await expect(inspector.getByText("Premium · symbol 5 of 6")).toBeVisible();
  await expect(inspector.getByText("8.0% target share")).toBeVisible();
  await expect(inspector.getByText("25×")).toBeVisible();
  await inspector.getByRole("button", { name: "Open in Reels →" }).click();
  await expect(
    page.getByRole("button", {
      name: "Reel 1, stop 3, Diamond, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Diamond stops per reel")).toContainText(
    "1 / 10",
  );
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await expect(diamond).toHaveAttribute("aria-pressed", "true");
  await expect(library.getByRole("textbox")).toHaveCount(0);
  if (phone) await openUtilityPanel(page, "Inspector");
  await inspector.getByRole("button", { name: "Open in Paytable →" }).click();
  await expect(
    page.getByRole("button", { name: "Diamond, 5 matches, 25×, Auto" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectSingleMode(page);
  if (phone) await expect(page.getByLabel("Game mode")).toHaveValue("base");

  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  const weightSlider = inspector.getByRole("slider", { name: "Weight" });
  const weightField = inspector.getByRole("spinbutton", {
    name: "Weight value",
  });
  const limits = "Enter a whole number from 1 to 60.";
  await expect(weightField).toHaveAccessibleDescription(limits);
  await weightField.fill("0");
  await weightField.press("Enter");
  await expect(inspector.getByRole("alert")).toHaveText(limits);
  await expect(weightField).toHaveAccessibleDescription(limits);
  await weightField.press("Escape");
  await expect(inspector.getByRole("alert")).toHaveCount(0);
  await expect(weightField).toHaveAccessibleDescription(limits);
  await weightSlider.focus();
  await weightSlider.fill("18");
  await expect(
    inspector.getByRole("button", { name: "Weight: ◆ Locked" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(weightSlider).toHaveValue("8");
  await expect(
    inspector.getByRole("button", { name: "Weight: Auto" }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Clustering: Auto" }).click();
  await expect(
    inspector.getByRole("button", { name: "Clustering: ◆ Locked" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await undoDraft(page);

  if (phone) await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByLabel("Name", { exact: true }).fill("Sapphire");
  await inspector.getByRole("tab", { name: "Preview" }).click();
  await utilityPanel(page, "Preview")
    .getByRole("tab", { name: "Inspector" })
    .click();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Sapphire",
  );
  await inspector
    .getByLabel("Groups", { exact: true })
    .fill("Classic, Top pays, Blue");
  await inspector
    .getByRole("combobox", { name: "Tier", exact: true })
    .selectOption("High");
  await inspector.getByLabel("Rarity weight", { exact: true }).fill("9");
  await inspector
    .getByLabel("Rarity weight fit permission")
    .selectOption("Bounded");
  await inspector.getByLabel("Rarity weight minimum").fill("10");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await expect(inspector.getByRole("alert")).toContainText("fit bounds");
  await inspector.getByLabel("Rarity weight minimum").fill("7");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await expect(
    inspector.getByRole("heading", { name: "Sapphire", exact: true }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(
    library.getByRole("button", { name: "Sapphire" }),
  ).toHaveAccessibleDescription(/25×/u);
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Groups", { exact: true })).toHaveValue(
    "Classic, Top pays",
  );
  await expect(
    inspector.getByLabel("Rarity weight fit permission"),
  ).toHaveValue("Auto");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Diamond",
  );
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await expect(diamond).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("returns focus after a removed opener and preserves an unapplied name when rotating", async ({
  page,
  hasTouch,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSymbols(page);
  const diamond = page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name: "Diamond", exact: true });
  const openDiamond = () => (hasTouch ? diamond.tap() : diamond.click());
  // Simulate a browser that leaves focus on the previously selected section
  // until the sheet opens. The tap or click still activates the row.
  await diamond.evaluate((row) =>
    row.addEventListener("mousedown", (event) => event.preventDefault(), {
      once: true,
    }),
  );
  await openDiamond();
  await closePhonePanelSheet(page);
  await expect(diamond).toBeFocused();
  await openDiamond();
  await page.getByRole("button", { name: "Open in Reels →" }).click();
  await expect(
    page.getByRole("button", { name: "More", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await openDiamond();
  const sheet = utilityPanel(page, "Inspector");
  await sheet.getByText("Symbol settings").click();
  await sheet.getByLabel("Name", { exact: true }).fill("Sapphire");
  await expect(
    sheet.getByRole("button", { name: "Done", exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 844, height: 390 });
  const column = utilityPanel(page, "Inspector");
  await expect(column.getByLabel("Name", { exact: true })).toHaveValue(
    "Sapphire",
  );
  await expect(
    column.getByRole("button", { name: "Close Inspector" }),
  ).toBeDisabled();
  await column.getByRole("button", { name: "Apply changes" }).click();
  await expect(
    column.getByRole("heading", { name: "Sapphire", exact: true }),
  ).toBeVisible();
});

test("previews constrained pay rows and applies or undoes one revision", async ({
  page,
}) => {
  await openSymbols(page);
  const phone = isPhoneViewport(page);
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  const table = page.getByRole("table", { name: "Paytable" });
  const inspector = utilityPanel(page, "Inspector");
  const diamond4 = table.getByRole("button", { name: /^Diamond, 4 matches/ });
  const diamond5 = table.getByRole("button", { name: /^Diamond, 5 matches/ });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await diamond5.press("Enter");
  await expect(
    inspector.getByRole("slider", { name: "Exact award slider" }),
  ).toBeFocused();
  await inspector.getByRole("switch", { name: "Lock" }).click();
  if (phone) {
    const preset = inspector
      .getByRole("group", { name: "Common awards" })
      .getByRole("button", { name: "0.1×", exact: true });
    const dimensions = await preset.evaluate((element) => ({
      width: element.getBoundingClientRect().width,
      height: element.getBoundingClientRect().height,
      type: Number.parseFloat(getComputedStyle(element).fontSize),
    }));
    expect(dimensions.width).toBeGreaterThanOrEqual(44);
    expect(dimensions.height).toBeGreaterThanOrEqual(44);
    expect(dimensions.type).toBeGreaterThanOrEqual(12);
  }
  await inspector.getByLabel("Award ×").fill("25.05");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(inspector.getByRole("alert")).toContainText("multiple of 0.1×");
  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
  } else {
    await expect(undo).toBeDisabled();
  }
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Cell increment (×)").fill("0.01");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await closePhonePanelSheet(page);
  await expect(diamond5).toHaveAccessibleName(
    "Diamond, 5 matches, 25.05×, Locked",
  );

  await diamond4.click();
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Optimizer control").selectOption("Bounded");
  await inspector.getByLabel("Minimum ×").fill("4");
  await inspector.getByLabel("Maximum ×").fill("8");
  await inspector.getByRole("button", { name: "Apply bounds" }).click();
  await page.getByRole("button", { name: "Gentle" }).click();
  await closePhonePanelSheet(page);
  await expect(diamond4).toHaveAccessibleName(
    "Diamond, 4 matches, 5×, Bounded, proposed 8×",
  );
  await expect(diamond5).toHaveAccessibleName(
    "Diamond, 5 matches, 25.05×, Locked",
  );
  if (phone) await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Cancel preview" }).click();
  await closePhonePanelSheet(page);
  await expect(diamond4).toHaveAccessibleName(
    "Diamond, 4 matches, 5×, Bounded",
  );
  if (phone) await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Gentle" }).click();
  await page.getByRole("button", { name: "Apply to row" }).click();
  await closePhonePanelSheet(page);
  await expect(diamond4).toHaveAccessibleName(
    "Diamond, 4 matches, 8×, Bounded",
  );
  await undoDraft(page);
  await expect(diamond4).toHaveAccessibleName(
    "Diamond, 4 matches, 5×, Bounded",
  );

  const cherry4 = table.getByRole("button", { name: /^Cherry, 4 matches/ });
  const cherry5 = table.getByRole("button", { name: /^Cherry, 5 matches/ });
  await cherry5.click();
  await page.getByRole("button", { name: "Steep" }).click();
  await closePhonePanelSheet(page);
  await expect(cherry4).toHaveAccessibleName("Cherry, 4 matches, 0.5×, Auto");
  await expect(cherry5).toHaveAccessibleName(
    "Cherry, 5 matches, 1×, Auto, proposed 2.5×",
  );
  if (phone) await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Apply to row" }).click();
  await closePhonePanelSheet(page);
  await expect(cherry5).toHaveAccessibleName("Cherry, 5 matches, 2.5×, Auto");
  await undoDraft(page);
  await expect(cherry5).toHaveAccessibleName("Cherry, 5 matches, 1×, Auto");

  await cherry4.click();
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Optimizer control").selectOption("Disabled");
  await inspector.getByRole("button", { name: "Disable award" }).click();
  await closePhonePanelSheet(page);
  await expect(cherry4).toHaveAccessibleName("Cherry, 4 matches, —, Disabled");
  await undoDraft(page);
  await expect(cherry4).toHaveAccessibleName("Cherry, 4 matches, 0.5×, Auto");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("keeps the selected symbol, reel locks and award rules across editors and undo", async ({
  page,
}) => {
  await openSymbols(page);
  const phone = isPhoneViewport(page);
  const views = page.getByRole("group", { name: "Game views" });
  const reels = views.getByRole("button", { name: "Reels", exact: true });
  const paytable = views.getByRole("button", { name: "Paytable", exact: true });
  const bank = page.getByRole("group", { name: "Reel bank" });
  const inspector = utilityPanel(page, "Inspector");
  const diamondStop = bank.getByRole("button", {
    name: /^Reel 1, stop 3, Diamond/u,
  });
  const diamondAward = page.getByRole("button", {
    name: /^Diamond, 4 matches/u,
  });

  await reels.click();
  await diamondStop.click();
  await inspector
    .getByRole("switch", { name: "Lock stop", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await paytable.click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Diamond",
  );
  await closePhonePanelSheet(page);
  await diamondAward.click();
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("5.05");
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Cell increment (×)").fill("0.05");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await closePhonePanelSheet(page);
  await expect(diamondAward).toHaveAccessibleName(
    "Diamond, 4 matches, 5.05×, Locked",
  );

  await reels.click();
  await expect(diamondStop).toHaveAttribute("aria-pressed", "true");
  await expect(diamondStop).toHaveAccessibleName(/locked$/u);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("button", { name: "Swap this stop" }),
  ).toBeDisabled();
  await closePhonePanelSheet(page);
  await bank.getByRole("button", { name: /^Reel 1, stop 2, Bell/u }).click();
  await inspector.getByRole("button", { name: "Swap this stop" }).click();
  await closePhonePanelSheet(page);
  await bank.getByRole("button", { name: /^Reel 1, stop 4, Lemon/u }).click();
  await closePhonePanelSheet(page);
  await expect(
    bank.getByRole("button", { name: /^Reel 1, stop 4, Bell/u }),
  ).toHaveAttribute("aria-pressed", "true");

  await paytable.click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Bell",
  );
  await closePhonePanelSheet(page);
  await expect(diamondAward).toHaveAccessibleName(
    "Diamond, 4 matches, 5.05×, Locked",
  );
  await diamondAward.click();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expect(diamondAward).toHaveAccessibleName(
    "Diamond, 4 matches, 5.05×, Locked",
  );
  await undoDraft(page);
  await expect(diamondAward).toHaveAccessibleName(
    "Diamond, 4 matches, 5×, Auto",
  );
  await expect(diamondAward).toHaveAttribute("aria-pressed", "true");
  await reels.click();
  await expect(diamondStop).toHaveAttribute("aria-pressed", "true");
  await expect(diamondStop).toHaveAccessibleName(/locked$/u);
  await expect(
    bank.getByRole("button", { name: /^Reel 1, stop 2, Bell/u }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", { name: /^Reel 1, stop 4, Lemon/u }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("shares undo between Targets and Paytable, including a disabled award", async ({
  page,
}) => {
  await openSymbols(page);
  const game = page.getByRole("button", { name: "Game", exact: true });
  const targets = page.getByRole("button", { name: "Targets", exact: true });
  const award = page.getByRole("button", { name: /^Diamond, 4 matches/u });
  const payout = page.getByRole("button", { name: "2× payout", exact: true });
  const inspector = utilityPanel(page, "Inspector");
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });

  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await award.click();
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("5.1");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await closePhonePanelSheet(page);
  await targets.click();
  await payout.click();
  await chance.fill("8");
  await chance.press("Enter");
  await closePhonePanelSheet(page);
  await expect(payout).toContainText("8%");

  await game.click();
  await expect(award).toHaveAccessibleName("Diamond, 4 matches, 5.1×, Locked");
  await award.click();
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Optimizer control").selectOption("Disabled");
  await inspector.getByRole("button", { name: "Disable award" }).click();
  await closePhonePanelSheet(page);
  await expect(award).toHaveAccessibleName("Diamond, 4 matches, —, Disabled");
  await targets.click();
  await expect(payout).toContainText("8%");
  await game.click();
  await expect(award).toHaveAccessibleName("Diamond, 4 matches, —, Disabled");
  await award.click();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expect(award).toHaveAccessibleName("Diamond, 4 matches, 5.1×, Locked");
  await undoDraft(page);
  await expect(award).toHaveAccessibleName("Diamond, 4 matches, 5.1×, Locked");
  await targets.click();
  await expect(payout).toContainText("7%");
});

test("requires explicit remapping and keeps edits out of the legacy workspace", async ({
  page,
  checkSavedGameReads,
}) => {
  await openSymbols(page);
  const phone = isPhoneViewport(page);
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByRole("button", { name: "Delete symbol" }).click();
  const remove = inspector.getByRole("button", {
    name: "Remap and delete Diamond",
  });
  await expect(remove).toBeDisabled();
  await inspector.getByLabel("Replacement symbol").selectOption("star");
  await expect(
    inspector.getByText(/Star keeps its existing awards/),
  ).toBeVisible();
  await remove.click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: "Diamond", exact: true }),
  ).toHaveCount(0);
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Diamond",
  );
  await inspector.getByLabel("Name", { exact: true }).fill("Unapplied name");
  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
    await inspector.getByRole("button", { name: "Apply changes" }).click();
    await closePhonePanelSheet(page);
  } else {
    // Overview comes before Symbols, and the name isn't applied yet.
    await page.goBack();
    await expect(
      page.getByText(/^Apply or discard the unapplied .+ edit first\.$/u),
    ).toBeVisible();
    await expect(page).toHaveURL(/studio-section=symbols/u);
  }
  // Holding the Back button picks Home, past the Overview entry.
  await page.evaluate(() => window.history.go(-2));
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.history.go(2));
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Unapplied name",
  );
  await closePhonePanelSheet(page);
  await clickStudioHome(page);
  const discard = page.getByRole("alertdialog");
  await discard.getByRole("button", { name: "Cancel" }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Unapplied name",
  );
  await closePhonePanelSheet(page);
  await clickStudioHome(page);
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await checkSavedGameReads();
});

test("says what blocks a delete, leads to Features and leaves a cancelled delete alone", async ({
  page,
}) => {
  await openSymbols(page, "Start Orchard Free Spins");
  const phone = isPhoneViewport(page);
  const library = page.getByRole("group", { name: "Symbol library" });
  const star = library.getByRole("button", { name: "Star", exact: true });
  await expect(star).toHaveAccessibleDescription(
    /12\.0% of weight, \d+\.\d% of reel stops \(\d+ of \d+\)/u,
  );
  if (phone) {
    const box = await star.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await star.click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  const removal = inspector.getByRole("region", { name: "Disable or delete" });
  await expect(removal).toContainText(
    "Star starts Free Spins. Choose another trigger symbol before you disable or delete it.",
  );
  await expect(
    removal.getByRole("button", { name: "Delete symbol" }),
  ).toBeDisabled();
  await removal.getByRole("button", { name: "Open Features" }).click();
  await expect(
    page.getByRole("heading", { name: "Features", level: 1 }),
  ).toBeVisible();
  if (phone) await expect(inspector).toBeHidden();

  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await library.getByRole("button", { name: "Cherry", exact: true }).click();
  await inspector.getByText("Symbol settings").click();
  await inspector.getByRole("button", { name: "Delete symbol" }).click();
  await inspector.getByLabel("Replacement symbol").selectOption("bell");
  await inspector.getByRole("button", { name: "Cancel" }).click();
  await expect(
    inspector.getByRole("button", { name: "Delete symbol" }),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(
    library.getByRole("button", { name: "Cherry", exact: true }),
  ).toBeVisible();
  // Phones keep Undo in the draft menu.
  if (!phone)
    await expect(
      page.getByRole("button", { name: "Undo", exact: true }),
    ).toBeDisabled();
});

test("falls back from an invalid route and opens Export directly in an opted-in tab", async ({
  page,
}) => {
  await openSymbols(page);
  await page.goto("/?studio-preview=unregistered&capability=lines-export");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("studio-preview") === "game",
  );
  await expect(
    page.getByRole("heading", { name: "Game overview" }),
  ).toBeVisible();

  await page.goto("/?studio-preview=export");
  await expect(page).toHaveURL(/studio-preview=export$/u);
  await expect(
    page.getByRole("button", { name: "Export", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Readiness", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Generation run" }),
  ).toHaveValue("");
  await expect(page.getByRole("button", { name: /download/iu })).toHaveCount(0);
});

test("reviews exact bounds and can undo opting out of an existing award tie", async ({
  page,
}) => {
  await openSymbols(page);
  const phone = isPhoneViewport(page);
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  const table = page.getByRole("table", { name: "Paytable" });
  const inspector = utilityPanel(page, "Inspector");
  const lemon = table.getByRole("button", { name: /^Lemon, 4 matches/ });
  const steep = page.getByRole("button", { name: "Steep" });

  await lemon.click();
  await steep.press("Enter");
  await expect(page.getByText(/equal awards are kept tied/i)).toBeVisible();
  await page.getByRole("button", { name: "Cancel preview" }).press("Enter");
  await expect(steep).toBeFocused();
  await openPayAdvanced(inspector);
  const ties = inspector.getByRole("checkbox", {
    name: "Keep equal awards tied",
  });
  const policy = inspector.getByLabel("Optimizer control");
  await ties.uncheck();
  await inspector.getByRole("button", { name: "Set automatic" }).press("Enter");
  await expect(policy).toBeFocused();
  await steep.press("Enter");
  await closePhonePanelSheet(page);
  await expect(lemon).toHaveAccessibleName(/proposed 1×/u);
  if (phone) await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Apply to row" }).press("Enter");
  await expect(steep).toBeFocused();
  await closePhonePanelSheet(page);
  await expect(lemon).toHaveText("1×");
  await undoDraft(page);
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(ties).not.toBeChecked();
  await closePhonePanelSheet(page);
  await undoDraft(page);
  await expect(lemon).toHaveText("0.5×");
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(ties).toBeChecked();
  await closePhonePanelSheet(page);

  const diamond5 = table.getByRole("button", { name: /^Diamond, 5 matches/ });
  await diamond5.click();
  await policy.selectOption("Bounded");
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Cell increment (×)").fill("0.05");
  await inspector.getByLabel("Maximum ×").fill("27");
  await inspector.getByLabel("Minimum ×").fill("26.01");
  await expect(
    inspector
      .getByRole("status")
      .filter({ hasText: "Award changes from 25× to 26.05×." }),
  ).toHaveText("Award changes from 25× to 26.05×.");
  if (phone) {
    await expect(
      inspector.getByRole("button", { name: "Done", exact: true }),
    ).toBeDisabled();
  } else {
    await expect(diamond5).toHaveText("25×");
  }
  const apply = inspector.getByRole("button", { name: "Apply bounds" });
  await apply.press("Enter");
  await expect(policy).toBeFocused();
  await closePhonePanelSheet(page);
  await expect(diamond5).toHaveAccessibleName(
    "Diamond, 5 matches, 26.05×, Bounded",
  );

  const diamond4 = table.getByRole("button", { name: /^Diamond, 4 matches/ });
  await diamond4.click();
  await policy.selectOption("Bounded");
  await inspector.getByLabel("Minimum ×").fill("2");
  await inspector.getByLabel("Maximum ×").fill("2.2");
  await expect(inspector.getByRole("alert")).toContainText(/Tier order.*Star/u);
  await expect(apply).toBeDisabled();
  await inspector.getByRole("button", { name: "Cancel edit" }).press("Enter");
  await expect(policy).toBeFocused();
  await closePhonePanelSheet(page);
  await expect(diamond4).toHaveText("5×");
  if (phone) await openUtilityPanel(page, "Inspector");
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("2");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await closePhonePanelSheet(page);
  await lemon.click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/Diamond has no feasible progression/u),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("portals paytable settings, unlock toggle, and reel navigation while keeping pending progression banner clean", async ({
  page,
}) => {
  await openSymbols(page);
  const phone = isPhoneViewport(page);
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  const game = page.getByRole("region", { name: "Game" });
  await expect(
    page.getByText("Pays per line as a multiple of the base wager."),
  ).toBeVisible();
  await expect(
    game.getByRole("button", { name: "Fit this paytable row" }),
  ).toHaveCount(0);
  await expect(
    game.getByRole("textbox", { name: "Default increment (×)" }),
  ).toHaveCount(0);

  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Paytable settings", { exact: true }).click();
  await expect(
    inspector.getByRole("textbox", { name: "Default increment (×)" }),
  ).toHaveValue("0.1");

  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: /^Diamond, 5 matches/u }).click();
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await expect(inspector.getByRole("switch", { name: "Lock" })).toBeVisible();
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: "Diamond, 5 matches, 25×, Auto" }),
  ).toBeVisible();

  if (phone) await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Gentle" }).click();
  await expect(page.getByText(/would change/i)).toBeVisible();
  await page.getByRole("button", { name: "Cancel preview" }).click();

  await inspector.getByRole("button", { name: "Find on reels →" }).click();
  await closePhonePanelSheet(page);
  await expect(page.getByRole("group", { name: "Reel bank" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

async function renameSymbol(page: Page, from: string, to: string) {
  await page
    .getByRole("group", { name: "Symbol library" })
    .getByRole("button", { name: from, exact: true })
    .click();
  const inspector = utilityPanel(page, "Inspector");
  const name = inspector.getByLabel("Name", { exact: true });
  if (!(await name.isVisible()))
    await inspector.getByText("Symbol settings").click();
  await name.fill(to);
  await inspector.getByRole("button", { name: "Apply changes" }).click();
}

/** The longest names the editor allows, in its widest letter. */
const longName = (letter: string) => letter.repeat(48);

test("keeps a wide symbol library whole with long names, a disabled symbol and Free Spins", async ({
  page,
}) => {
  // Phones are edited at a desktop width, then checked at their own.
  const phone = isPhoneViewport(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openSymbols(page, "Start Orchard Free Spins");

  const library = page.getByRole("group", { name: "Symbol library" });
  await library.getByRole("button", { name: "Cherry", exact: true }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByText("Symbol settings").click();
  await inspector.getByRole("button", { name: "Disable", exact: true }).click();
  await inspector.getByLabel("Replacement symbol").selectOption("bell");
  await inspector
    .getByRole("button", { name: "Remap and disable Cherry" })
    .click();
  await renameSymbol(page, "Lemon", longName("W"));
  await renameSymbol(page, "Bell", longName("M"));
  // Selecting a long name puts it in the share readout too.
  await library
    .getByRole("button", { name: longName("W"), exact: true })
    .click();
  if (phone) await page.setViewportSize({ width: 390, height: 844 });

  const card = page.locator(".studio-symbol-catalog");
  const head = await rect(card.locator(".studio-symbol-catalog-header"));
  const table = await rect(card.locator(".studio-symbol-list"));
  // Nothing in the header paints past its right edge.
  expect(
    await card
      .locator(".studio-symbol-catalog-header")
      .evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(0);
  await expectNoPageScroll(page);
  if (phone) {
    expect(table.y).toBeGreaterThanOrEqual(head.bottom - 0.5);
    return;
  }
  expect(table.x).toBeGreaterThanOrEqual(head.right - 0.5);
  const whole = await rect(card);
  expect(table.right).toBeLessThanOrEqual(whole.right);
  expect((await rect(card.locator("table"))).right).toBeLessThanOrEqual(
    table.right + 0.5,
  );

  // The notes hold no controls, so Tab leaves the last row for the Inspector.
  await library.getByRole("button").last().focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("complementary", { name: "Inspector" }).locator(":focus"),
  ).toHaveCount(1);

  // Free Spins adds a third note, which stays under the header.
  await page
    .getByRole("radiogroup", { name: "Game mode" })
    .getByRole("radio", { name: "Free Spins", exact: true })
    .click();
  const note = card.locator(".studio-symbol-catalog-note");
  await expect(note.locator("p")).toHaveCount(3);
  const header = await rect(card.locator(".studio-symbol-catalog-header"));
  const notes = await rect(note);
  expect(notes.y).toBeGreaterThanOrEqual(header.bottom - 0.5);
  expect(notes.right).toBeLessThanOrEqual(
    (await rect(card.locator(".studio-symbol-list"))).x + 0.5,
  );
  await expectNoPageScroll(page);
});

test("grows a wide paytable past 1100px before its matrix scrolls", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSymbols(page);
  await renameSymbol(page, "Lemon", longName("W"));
  const views = page.getByRole("group", { name: "Game views" });
  await views.getByRole("button", { name: "Win rules", exact: true }).click();
  await openRulesGrid(page);
  await page
    .getByRole("group", { name: "Grid dimension presets" })
    .getByRole("button", { name: "7×7", exact: true })
    .click();
  await views.getByRole("button", { name: "Paytable", exact: true }).click();

  const panel = page.locator(".studio-pay-table-panel");
  const matrix = page.locator(".studio-pay-matrix");
  const scrolls = () =>
    matrix.evaluate((element) => element.scrollWidth - element.clientWidth);
  const whole = () => rect(page.locator(".studio-paytable"));
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await expectNoPageScroll(page);
  if (phone) {
    expect((await rect(panel)).width).toBeCloseTo((await whole()).width, 0);
    return;
  }

  expect((await rect(panel)).width).toBeGreaterThan(1100);
  expect((await rect(panel)).width).toBeLessThanOrEqual((await whole()).width);
  expect(await scrolls()).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1600, height: 900 });
  expect((await rect(panel)).width).toBeCloseTo((await whole()).width, 0);
  expect(await scrolls()).toBeGreaterThan(0);
  await expectNoPageScroll(page);

  // Arrow keys reach every cell, scrolled out of sight or not.
  const rows = page
    .getByRole("table", { name: "Paytable" })
    .locator("tbody tr");
  const height = await rows.count();
  const width = await rows
    .first()
    .locator("[data-tour='paytable-cell']")
    .count();
  expect(width).toBe(5);
  await rows.first().locator("[data-tour='paytable-cell']").first().focus();
  for (let row = 0; row < height; row += 1) {
    for (let step = 0; step < width; step += 1) {
      const column = row % 2 ? width - 1 - step : step;
      const cell = rows
        .nth(row)
        .locator("[data-tour='paytable-cell']")
        .nth(column);
      await expect(cell).toBeFocused();
      await expect(cell).toBeInViewport();
      if (step < width - 1)
        await page.keyboard.press(row % 2 ? "ArrowLeft" : "ArrowRight");
    }
    if (row < height - 1) await page.keyboard.press("ArrowDown");
  }
});

test("stops the paytable's progression issues at 1100px", async ({ page }) => {
  const phone = isPhoneViewport(page);
  if (!phone) await page.setViewportSize({ width: 1920, height: 1080 });
  await openSymbols(page, "Start Orchard Free Spins");
  await page
    .getByRole("group", { name: "Game views" })
    .getByRole("button", { name: "Paytable", exact: true })
    .click();
  // A 3-match award above the 4-match one makes the row's pays fall.
  await page.getByRole("button", { name: /^Cherry, 3 matches/u }).click();
  if (phone) await openUtilityPanel(page, "Inspector");
  // Locking the cell turns its award into a field.
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("100");
  await inspector.getByRole("button", { name: "Apply & lock" }).click();
  await closePhonePanelSheet(page);

  const notice = page.locator(".studio-pay-issues");
  await expect(notice).toBeVisible();
  const width = (await rect(notice)).width;
  if (phone)
    expect(width).toBeCloseTo(
      (await rect(page.locator(".studio-paytable"))).width,
      0,
    );
  else expect(width).toBeCloseTo(1100, 0);
  await expectNoPageScroll(page);
});
