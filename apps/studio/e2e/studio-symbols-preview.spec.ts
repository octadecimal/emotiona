import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function openSymbols(page: Page) {
  await page.goto("/?studio-preview=paytable");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(page).toHaveURL(/studio-preview=game$/u);
}

test("opens Symbols, follows Diamond's references and undoes inspector changes", async ({
  page,
}) => {
  await openSymbols(page);
  await expect(
    page.getByRole("button", { name: "Targets Unavailable" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Export Unavailable" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Reels", exact: true }),
  ).toBeEnabled();
  const library = page.getByRole("table", { name: "Symbol library" });
  const diamond = library.getByRole("button", { name: "Diamond", exact: true });
  await diamond.focus();
  await diamond.press("Enter");
  await expect(diamond).toHaveAttribute("aria-pressed", "true");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(
    inspector.getByRole("heading", { name: "Diamond", exact: true }),
  ).toBeVisible();
  await expect(library.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Reel 1, stop 3, Diamond, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(inspector.getByLabel("Diamond stops per reel")).toContainText(
    "1 / 10",
  );
  await page.getByRole("button", { name: "Paytable references" }).click();
  await expect(page.getByText("25×", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Game mode")).toHaveValue("base");

  await inspector.getByLabel("Name", { exact: true }).fill("Sapphire");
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
  await expect(page.getByText("25×", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.getByLabel("Groups", { exact: true })).toHaveValue(
    "Classic, Top pays",
  );
  await expect(
    inspector.getByLabel("Rarity weight fit permission"),
  ).toHaveValue("Auto");
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Diamond",
  );
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await expect(diamond).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("requires explicit remapping and keeps edits out of the legacy workspace", async ({
  page,
}) => {
  await openSymbols(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.startsWith("/api/games") &&
      request.method() !== "GET"
    )
      writes.push(request.method());
  });
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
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
  await expect(
    page.getByRole("button", { name: "Diamond", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Diamond",
  );
  await inspector.getByLabel("Name", { exact: true }).fill("Unapplied name");
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await page.goForward();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Unapplied name",
  );
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  const discard = page.getByRole("alertdialog");
  await discard.getByRole("button", { name: "Cancel" }).click();
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
    "Unapplied name",
  );
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("falls back from an unfinished direct route in an opted-in tab", async ({
  page,
}) => {
  await openSymbols(page);
  await page.goto("/?studio-preview=export&capability=export");
  await expect(page).toHaveURL(/studio-preview=game/u);
  await expect(
    page.getByRole("heading", { name: "Symbol library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export Unavailable" }),
  ).toBeDisabled();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
});
