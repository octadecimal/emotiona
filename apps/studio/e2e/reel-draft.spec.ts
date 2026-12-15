import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const path = "/src/reels/draft/index.html";
const reel = (page: Page, number: number) =>
  page.getByRole("region", { name: `Reel ${number}`, exact: true });
const stops = (page: Page, number: number) =>
  reel(page, number).getByRole("button", { name: /^Stop / });

async function selectReel(page: Page, number: number) {
  const picker = page.getByRole("combobox", { name: "Edit reel" });
  if (await picker.isVisible()) await picker.selectOption(String(number));
}

test("compares the starter, a reordered reference, and a sampled forecast", async ({
  page,
}) => {
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Reel strips" }),
  ).toBeVisible();
  const current = page.getByRole("region", { name: "Current draft forecast" });
  await expect(current).toContainText("168.75%");
  await expect(current).toContainText("Exact joint forecast");
  const scenario = page.getByRole("combobox", { name: "Scenario" });
  await scenario.selectOption("reference");
  const baseline = page.getByRole("region", { name: "Baseline forecast" });
  await expect(baseline).toContainText("23.4375%");
  await selectReel(page, 2);
  await reel(page, 2).getByRole("button", { name: "Stop 1, A" }).click();
  await page.getByRole("button", { name: "Move down" }).click();
  await expect(current).toContainText("25%");
  await expect(baseline).toContainText("23.4375%");
  await scenario.selectOption("sampled");
  await expect(current).toContainText("65,536");
  await expect(current).toContainText("Exact RTP");
});

test("repairs a copied three-stop reel and affected paths before applying one resize edit", async ({
  page,
}) => {
  await page.goto(path);
  await selectReel(page, 5);
  await stops(page, 5).nth(5).click();
  for (let i = 0; i < 3; i++)
    await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(stops(page, 5)).toHaveCount(3);
  await page.getByRole("spinbutton", { name: "Columns" }).fill("6");
  await page.getByRole("spinbutton", { name: "Rows" }).fill("4");
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  const section = page.getByRole("region", { name: "Proposed resize" });
  await expect(section).toContainText("Copied reel 5 into proposed reel 6");
  await expect(section).toContainText("reels 5, 6");
  const apply = page.getByRole("button", { name: "Apply resize" });
  await expect(apply).toBeDisabled();
  for (const number of [5, 6]) {
    await selectReel(page, number);
    await stops(page, number).first().click();
    await page.getByRole("button", { name: "Insert after" }).click();
  }
  await expect(apply).toBeDisabled();
  for (const number of [1, 2, 3]) {
    await page
      .getByRole("button", { name: new RegExp(`^Line ${number}, rows`) })
      .click();
    await page
      .getByRole("radiogroup", { name: "Column 6" })
      .getByRole("radio", { name: `Row ${number}` })
      .click();
  }
  await apply.click();
  await expect(
    page.getByRole("table", { name: "Visible grid" }).getByRole("cell"),
  ).toHaveCount(24);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await selectReel(page, 5);
  await expect(stops(page, 5)).toHaveCount(3);
  await expect(
    page.getByRole("table", { name: "Visible grid" }).getByRole("cell"),
  ).toHaveCount(15);
  for (const number of [1, 2, 3]) {
    const rows = Array.from({ length: 5 }, () => number).join(", ");
    await expect(
      page.getByRole("button", { name: `Line ${number}, rows ${rows}` }),
    ).toBeVisible();
  }
  await page.getByRole("spinbutton", { name: "Columns" }).fill("4");
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  await expect(section).toContainText("Remove rightmost reel 5");
  await page.getByRole("button", { name: "Cancel resize" }).click();
  await selectReel(page, 5);
  await expect(stops(page, 5)).toHaveCount(3);
  await expect(
    page.getByRole("table", { name: "Visible grid" }).getByRole("cell"),
  ).toHaveCount(15);
});

test("shows changed payout keys and accepts valid explicit quota supply after reconciliation", async ({
  page,
}) => {
  await page.goto(path);
  await page
    .getByRole("combobox", { name: "Scenario" })
    .selectOption("reference");
  await selectReel(page, 2);
  await stops(page, 2).nth(1).click();
  await page.getByRole("button", { name: "Move down" }).click();
  const quotas = page.getByRole("region", { name: "Quotas and supply" });
  await expect(quotas).toContainText("Remove quotas for 8/1");
  await expect(
    page.getByRole("button", { name: "Apply draft" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Reconcile payout keys" }).click();
  await page
    .getByRole("combobox", { name: "Quota mode" })
    .selectOption("explicit");
  await page.getByRole("textbox", { name: "Quota 0/1" }).fill("2");
  await page.getByRole("textbox", { name: "Quota 4/1" }).fill("2");
  await expect(quotas).toContainText("8 draws needed");
  await page.getByRole("button", { name: "Apply draft" }).click();
  await expect(
    page.getByRole("region", { name: "Baseline forecast" }),
  ).toContainText("25%");
});

test("keeps touched and keyboard-selected stops below the sticky grid on a phone", async ({
  page,
  isMobile,
}) => {
  test.skip(
    !isMobile,
    "The phone project exercises touch and the sticky grid.",
  );
  await page.goto(path);
  await expect(reel(page, 2)).toBeHidden();
  await reel(page, 1)
    .getByRole("button", { name: "Previous window stop" })
    .tap();
  await stops(page, 1).nth(1).tap();
  await page.getByRole("button", { name: "Move down" }).tap();
  await expect(stops(page, 1).nth(2)).toBeFocused();
  await page.getByRole("button", { name: "Move up" }).tap();
  await stops(page, 1).nth(1).press("Home");
  const focused = stops(page, 1).first();
  await expect(focused).toBeFocused();
  await expect
    .poll(() =>
      focused.evaluate((button) => {
        const preview = document.querySelector(".reel-preview");
        const top = button.getBoundingClientRect().top;
        return top >= (preview?.getBoundingClientRect().bottom ?? 0);
      }),
    )
    .toBe(true);
  await expect(
    page.getByRole("table", { name: "Visible grid" }),
  ).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);
});
