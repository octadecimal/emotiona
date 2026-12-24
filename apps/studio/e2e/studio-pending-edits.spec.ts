import { expect, test } from "@playwright/test";
import { join } from "node:path";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  undoDraft,
  utilityPanel,
} from "./studio-panels";

async function openOrchard(page: Parameters<typeof openStage>[0]) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();
}

test("resolves, rejects, rotates and undoes pending edits across stages at desktop and phone widths", async ({
  page,
}) => {
  const phone = isPhoneViewport(page);
  await page.setViewportSize(
    phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await openOrchard(page);

  // 1. Paytable award: apply from Targets, then reject invalid award from Targets.
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page.getByRole("button", { name: /^Cherry, 5 matches/u }).click();
  const inspector = utilityPanel(page, "Inspector");
  await inspector.getByRole("switch", { name: "Lock" }).click();
  await inspector.getByLabel("Award ×").fill("4");

  const shotDir = process.env["CAPTURE_SLICE30_DIR"];
  if (!phone) {
    const headerGroup = page.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await expect(
      headerGroup.getByRole("button", { name: "Apply & lock" }),
    ).toBeVisible();
    await expect(
      headerGroup.getByRole("button", { name: "Discard" }),
    ).toBeVisible();
    if (shotDir) {
      await page.screenshot({
        path: join(shotDir, "slice30-desktop-header-1440x900.png"),
      });
    }
  } else {
    // Switching to Preview hides the form; fallback recovery stays reachable in the sheet.
    await inspector.getByRole("tab", { name: "Preview", exact: true }).click();
    const previewSheet = utilityPanel(page, "Preview");
    const sheetGroup = previewSheet.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await expect(
      sheetGroup.getByRole("button", { name: "Apply & lock" }),
    ).toBeVisible();
    await expect(
      sheetGroup.getByRole("button", { name: "Discard" }),
    ).toBeVisible();
    if (shotDir) {
      await page.screenshot({
        path: join(shotDir, "slice30-phone-sheet-390x844.png"),
      });
    }
    await sheetGroup.getByRole("button", { name: "Apply & lock" }).click();
    await closePhonePanelSheet(page);
    await undoDraft(page);
  }

  if (!phone) {
    await openStage(page, "Targets");
    const noticeGroup = page.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await expect(
      page.getByText(/Unapplied paytable award edit in Game/u),
    ).toBeVisible();
    if (shotDir) {
      await page.screenshot({
        path: join(shotDir, "slice30-desktop-notice-1440x900.png"),
      });
    }
    // Rotate desktop -> phone -> desktop while on another stage: pending edit must survive!
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      page
        .getByRole("group", { name: "Pending paytable award actions" })
        .getByRole("button", { name: "Apply & lock" }),
    ).toBeVisible();
    if (shotDir) {
      await page.screenshot({
        path: join(shotDir, "slice30-phone-notice-390x844.png"),
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await noticeGroup.getByRole("button", { name: "Apply & lock" }).click();
    await expect(
      page.getByRole("heading", { name: "Payout mix", level: 1 }),
    ).toBeVisible();
    await expect(noticeGroup).toHaveCount(0);

    // Reject invalid Paytable default increment inside closed disclosure from Targets.
    await openStage(page, "Game");
    await openUtilityPanel(page, "Inspector");
    const paySummary = inspector.getByText("Paytable settings");
    await paySummary.click();
    await inspector.getByLabel("Default increment ×").fill("0");
    await paySummary.click();
    await openStage(page, "Targets");
    await page
      .getByRole("group", { name: "Pending default pay increment actions" })
      .getByRole("button", { name: "Set increment" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Paytable", level: 1 }),
    ).toBeVisible();
    await expect(inspector.getByLabel("Default increment ×")).toBeFocused();
    await expect(inspector.getByRole("alert")).toBeVisible();
    await page
      .getByRole("group", { name: "Pending default pay increment actions" })
      .getByRole("button", { name: "Discard" })
      .click();

    // Reject invalid Symbol settings inside closed disclosure from Targets.
    await page.getByRole("button", { name: "Symbols", exact: true }).click();
    await page.getByRole("button", { name: "Diamond", exact: true }).click();
    const symSummary = inspector.getByText("Symbol settings");
    await symSummary.click();
    await inspector.getByLabel("Name", { exact: true }).fill("");
    await symSummary.click();
    await openStage(page, "Targets");
    await page
      .getByRole("group", { name: "Pending symbol settings actions" })
      .getByRole("button", { name: "Apply changes" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Symbols", level: 1 }),
    ).toBeVisible();
    await expect(inspector.getByLabel("Name", { exact: true })).toBeFocused();
    await expect(inspector.getByRole("alert")).toBeVisible();
    await page
      .getByRole("group", { name: "Pending symbol settings actions" })
      .getByRole("button", { name: "Discard" })
      .click();

    // Reject invalid Reel frequencies inside closed disclosure from Targets.
    await page.getByRole("button", { name: "Reels", exact: true }).click();
    const reelSummary = inspector.getByText("Weights and arrangement");
    await reelSummary.click();
    await inspector.getByLabel("Cherry weight").fill("-1");
    await reelSummary.click();
    await openStage(page, "Targets");
    await page
      .getByRole("group", { name: "Pending reel frequencies actions" })
      .getByRole("button", { name: "Regenerate unlocked stops" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Reels", level: 1 }),
    ).toBeVisible();
    await expect(inspector.getByLabel("Cherry weight")).toBeFocused();
    await expect(inspector.getByRole("alert")).toBeVisible();
    await page
      .getByRole("group", { name: "Pending reel frequencies actions" })
      .getByRole("button", { name: "Discard" })
      .click();

    // Invalid Targets mix: Discard only from Game, no undo step added.
    await openStage(page, "Targets");
    await page.getByRole("button", { name: /2×/u }).click();
    await inspector.getByLabel("Chance (% of paid rounds)").fill("abc");
    await openStage(page, "Game");
    const mixGroup = page.getByRole("group", {
      name: "Pending target mix actions",
    });
    await expect(mixGroup.getByRole("button")).toHaveCount(1);
    await mixGroup.getByRole("button", { name: "Discard" }).click();
    await expect(mixGroup).toHaveCount(0);

    // Undo works cleanly after resolving pending edits.
    await undoDraft(page);
  }
});
