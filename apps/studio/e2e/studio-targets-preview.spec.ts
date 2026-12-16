import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function choosePreview(page: Page, source: string) {
  await page.goto("/?studio-preview=export");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Studio stages" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: source, exact: true }).click();
}

test("quick start rebalances live, groups a drag, and preserves the valid mix after invalid paste", async ({
  page,
}) => {
  await choosePreview(page, "Quick start");
  await expect(page).toHaveURL(/studio-preview=targets$/u);
  await expect(
    page.getByRole("button", { name: "Export Unavailable" }),
  ).toBeDisabled();
  const exact = page.getByRole("button", { name: "2× payout", exact: true });
  await expect(exact).toContainText("7%");
  await exact.press("Enter");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const slider = inspector.getByRole("slider", { name: "Adjust chance" });
  const value = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  if (!box) throw new Error("Expected the slider to be visible.");
  const x = (chance: number) => box.x + 8 + ((box.width - 16) * chance) / 35;
  const y = box.y + box.height / 2;
  await page.mouse.move(x(7), y);
  await page.mouse.down();
  await page.mouse.move(x(7.5), y, { steps: 3 });
  await expect(
    inspector.locator('dl[aria-label="Changes to range chances"]'),
  ).toContainText("17% →");
  await expect(page.locator('dl[aria-label="Planned totals"]')).toContainText(
    "96%",
  );
  await expect(page.locator('dl[aria-label="Planned totals"]')).toContainText(
    "35%",
  );
  await page.mouse.move(x(8), y, { steps: 3 });
  await expect(value).toHaveValue("8");
  await expect(
    page.locator('dl[aria-label="Changes to range chances"]'),
  ).toContainText("17% → 18%");
  await page.mouse.up();
  await undo.click();
  await expect(value).toHaveValue("7");
  await expect(undo).toBeDisabled();
  await value.fill("8");
  await value.press("Enter");
  await expect(exact).toContainText("8%");
  await expect(
    inspector.locator('dl[aria-label="Changes to range chances"]'),
  ).toContainText("17% → 18%");
  await slider.press("ArrowRight");
  await expect(value).toHaveValue("8.01");
  await value.selectText();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("8x"));
  await value.press("Control+V");
  await expect(value).toHaveValue("8x");
  await expect(inspector.getByRole("alert")).toContainText("last valid mix");
  await expect(exact).toContainText("8.01%");
  await inspector.getByRole("button", { name: "Restore valid values" }).click();
  await expect(value).toHaveValue("8.01");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("game-first and Targets share a draft and returning never writes a legacy save", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.startsWith("/api/games") &&
      request.method() !== "GET"
    )
      writes.push(request.method());
  });
  await choosePreview(page, "Start 5×3 Lines");
  await expect(page).toHaveURL(/studio-preview=game$/u);
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByLabel("Name", { exact: true }).fill("Sapphire");
  await inspector.getByRole("button", { name: "Apply changes" }).click();
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  for (const name of ["Below 1×", "5× to <20×", "20× to <100×"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await inspector
      .getByRole("button", { name: "Lock range chance", exact: true })
      .click();
  }
  await page.getByRole("button", { name: "1× to <5×", exact: true }).click();
  await page.getByRole("button", { name: "2× payout", exact: true }).click();
  const chance = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chance.fill("8");
  await expect(inspector.getByRole("alert")).toContainText(
    "unlock another range",
  );
  await expect(
    page.getByRole("button", { name: "2× payout", exact: true }),
  ).toContainText("7%");
  await chance.press("Escape");
  await expect(chance).toHaveValue("7");
  await page.getByRole("button", { name: "Game", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sapphire", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and return" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  expect(writes).toEqual([]);
});
