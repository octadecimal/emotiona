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

  // 1. Paytable award: header / phone-sheet recovery, rotation, and apply from Targets.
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
    // Rotate desktop -> phone -> desktop while on another stage: pending edit survives.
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

  // 2. Reject invalid Paytable default increment inside a closed disclosure from Targets (both 1440px and 390px).
  if (phone) {
    // Switch to desktop to navigate to Targets with an open inspector edit, then rotate to 390px for rejection.
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await openStage(page, "Game");
  await openUtilityPanel(page, "Inspector");
  const desktopInspector = page.getByRole("complementary", {
    name: "Inspector",
  });
  const paySummary = desktopInspector.getByText("Paytable settings");
  await paySummary.click();
  await desktopInspector.getByLabel("Default increment (×)").fill("0");
  await paySummary.click();
  await openStage(page, "Targets");
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("group", { name: "Pending default pay increment actions" })
    .getByRole("button", { name: "Set increment" })
    .click();
  const activeInspector = utilityPanel(page, "Inspector");
  await expect(
    activeInspector.getByLabel("Default increment (×)"),
  ).toBeFocused();
  await expect(activeInspector.getByRole("alert")).toBeVisible();
  if (phone) {
    await activeInspector
      .getByRole("button", { name: "Cancel increment" })
      .click();
    await closePhonePanelSheet(page);
  } else {
    await page
      .getByRole("group", { name: "Pending default pay increment actions" })
      .getByRole("button", { name: "Discard" })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Paytable", level: 1 }),
  ).toBeVisible();

  // 3. Reject invalid Symbol settings inside a closed disclosure from Targets (both 1440px and 390px).
  if (phone) await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Symbols", exact: true }).click();
  await page.getByRole("button", { name: "Diamond", exact: true }).click();
  await openUtilityPanel(page, "Inspector");
  const symSummary = desktopInspector.getByText("Symbol settings");
  await symSummary.click();
  await desktopInspector.getByLabel("Name", { exact: true }).fill("");
  await symSummary.click();
  await openStage(page, "Targets");
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("group", { name: "Pending symbol settings actions" })
    .getByRole("button", { name: "Apply changes" })
    .click();
  await expect(
    activeInspector.getByLabel("Name", { exact: true }),
  ).toBeFocused();
  await expect(activeInspector.getByRole("alert")).toBeVisible();
  if (phone) {
    await activeInspector.getByRole("button", { name: "Reset" }).click();
    await closePhonePanelSheet(page);
  } else {
    await page
      .getByRole("group", { name: "Pending symbol settings actions" })
      .getByRole("button", { name: "Discard" })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Symbols", level: 1 }),
  ).toBeVisible();

  // 4. Reject invalid Reel frequencies inside a closed disclosure from Targets (both 1440px and 390px).
  if (phone) await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  await openUtilityPanel(page, "Inspector");
  const reelSummary = desktopInspector.getByText("Weights and arrangement");
  await reelSummary.click();
  await desktopInspector.getByLabel("Cherry weight").fill("-1");
  await reelSummary.click();
  await openStage(page, "Targets");
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("group", { name: "Pending reel frequencies actions" })
    .getByRole("button", { name: "Regenerate unlocked stops" })
    .click();
  await expect(activeInspector.getByLabel("Cherry weight")).toBeFocused();
  await expect(activeInspector.getByRole("alert")).toBeVisible();
  if (phone) {
    await activeInspector
      .getByRole("tab", { name: "Preview", exact: true })
      .click();
    await utilityPanel(page, "Preview")
      .getByRole("group", { name: "Pending reel frequencies actions" })
      .getByRole("button", { name: "Discard" })
      .click();
    await closePhonePanelSheet(page);
  } else {
    await page
      .getByRole("group", { name: "Pending reel frequencies actions" })
      .getByRole("button", { name: "Discard" })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Reels", level: 1 }),
  ).toBeVisible();

  // 5. Independent weights (stage-content edit, inInspector: false): rotation, rejection from Targets without modal sheet, and apply.
  const sourcePanel = await openUtilityPanel(page, "Inspector");
  const drawSource = sourcePanel.getByLabel("Draw source");
  if (!(await drawSource.isVisible())) {
    await sourcePanel.getByText("Draw source", { exact: true }).click();
  }
  await drawSource.selectOption("independent");
  await closePhonePanelSheet(page);

  const weightsGroup = page.getByRole("group", {
    name: "Independent weights",
    exact: true,
  });
  await weightsGroup.getByLabel("Cherry weight").fill("-1");

  // Rotate to phone and back: must NOT open a modal Inspector sheet over the stage form.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("dialog", { name: "Inspector" })).toHaveCount(0);
  await expect(weightsGroup.getByLabel("Cherry weight")).toBeVisible();
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });

  // Switch to Targets and reject: returns to Reels with no modal sheet and focuses Cherry weight.
  await openStage(page, "Targets");
  await page
    .getByRole("group", { name: "Pending independent weights actions" })
    .getByRole("button", { name: "Apply weights" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Reels", level: 1 }),
  ).toBeVisible();
  if (phone) {
    await expect(page.getByRole("dialog", { name: "Inspector" })).toHaveCount(
      0,
    );
  }
  await expect(weightsGroup.getByLabel("Cherry weight")).toBeFocused();
  await expect(weightsGroup.getByRole("alert")).toBeVisible();

  // Fix value, switch to Targets, and apply from notice.
  await weightsGroup.getByLabel("Cherry weight").fill("12");
  await openStage(page, "Targets");
  await page
    .getByRole("group", { name: "Pending independent weights actions" })
    .getByRole("button", { name: "Apply weights" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Payout mix", level: 1 }),
  ).toBeVisible();

  // 6. Invalid Targets mix: Discard only from Game, no undo step added.
  if (phone) await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: /2×/u }).click();
  await openUtilityPanel(page, "Inspector");
  await desktopInspector.getByLabel("Chance (% of paid rounds)").fill("abc");
  await openStage(page, "Game");
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  const mixGroup = page.getByRole("group", {
    name: "Pending target mix actions",
  });
  await expect(mixGroup.getByRole("button")).toHaveCount(1);
  await mixGroup.getByRole("button", { name: "Discard" }).click();
  await expect(mixGroup).toHaveCount(0);

  // Undo works cleanly after resolving pending edits.
  await undoDraft(page);
});
