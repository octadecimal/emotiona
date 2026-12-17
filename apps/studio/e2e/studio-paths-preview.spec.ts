import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  expectUndoDisabled,
  isPhoneViewport,
  openUtilityPanel,
  redoDraft,
  undoDraft,
} from "./studio-panels";

async function openPaths(page: Page) {
  await page.goto("/?studio-preview=paylines");
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Paylines", exact: true }).click();
  return page.getByRole("region", { name: "Payline editor" });
}

test("edits geometry, rejects duplicates and generates all 243 paths in one revision", async ({
  page,
}) => {
  const editor = await openPaths(page);
  const cells = editor.getByRole("group", { name: "Payline positions" });
  const lines = editor.getByRole("group", { name: "Base lines" });
  await expect(editor.getByText("5 / 5 enabled · 243 possible")).toBeVisible();
  await editor.getByRole("button", { name: "Mirror ↕" }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "matches an enabled line",
  );
  await expectUndoDisabled(page);
  await editor.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(
    lines.getByRole("button", { name: "Line 6 disabled" }),
  ).toHaveAttribute("aria-pressed", "true");
  await editor.getByRole("button", { name: "Enable", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "matches an enabled line",
  );
  await editor.getByRole("button", { name: "Mirror ↕" }).click();
  await expect(
    cells.getByRole("button", { name: "Reel 1, row 3" }),
  ).toHaveAttribute("aria-pressed", "true");
  await cells.getByRole("button", { name: "Reel 1, row 2" }).click();
  await editor.getByRole("button", { name: "Enable", exact: true }).click();
  await expect(
    lines.getByRole("button", { name: "Line 6 enabled" }),
  ).toBeVisible();
  await editor.getByRole("button", { name: "All", exact: true }).click();
  await expect(cells.locator("polyline")).toHaveCount(6);
  await expect(cells.locator("polyline.studio-path-muted")).toHaveCount(5);
  await expect(cells.locator("polyline.studio-path-trace")).toHaveCount(1);
  const removeInspector = await openUtilityPanel(page, "Inspector");
  await removeInspector
    .getByRole("button", { name: /^Remove line 6$/u })
    .click();
  await closePhonePanelSheet(page);
  await expect(lines.getByRole("button")).toHaveCount(5);

  for (const count of [10, 20, 5]) {
    await editor
      .getByRole("combobox", { name: "Load preset" })
      .selectOption(String(count));
    await expect(lines.getByRole("button")).toHaveCount(count);
  }
  await editor.getByRole("button", { name: "Coverage", exact: true }).click();
  await expect(
    cells.getByRole("button", { name: "Reel 1, row 1, 2 enabled paths" }),
  ).toBeVisible();
  const inspector = await openUtilityPanel(page, "Inspector");
  const count = inspector.getByRole("spinbutton", { name: "Unique lines" });
  await count.fill("244");
  await inspector.getByRole("button", { name: "Generate lines" }).click();
  await closePhonePanelSheet(page);
  await expect(lines.getByRole("button")).toHaveCount(5);
  if (isPhoneViewport(page)) await openUtilityPanel(page, "Inspector");
  await count.fill("243");
  await inspector.getByRole("button", { name: "Generate lines" }).click();
  await expect(inspector.getByText("Min 81", { exact: true })).toBeVisible();
  await expect(inspector.getByText("Max 81", { exact: true })).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(lines.getByRole("button", { name: /enabled$/u })).toHaveCount(
    243,
  );
  await expect(
    cells.getByRole("button", { name: /81 enabled paths$/u }),
  ).toHaveCount(15);
  await undoDraft(page);
  await expect(lines.getByRole("button")).toHaveCount(5);
  await redoDraft(page);
  await expect(lines.getByRole("button")).toHaveCount(243);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("paints a scenario and compares the same grid before and after disabling a line", async ({
  page,
}) => {
  const editor = await openPaths(page);
  const generationRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === "POST" &&
      (/\/api\/generation\//u.test(path) || path === "/api/games")
    )
      generationRequests.push(path);
  });
  await editor.getByRole("button", { name: "Test in Win Rules →" }).click();
  const grid = page.getByRole("group", { name: "Scenario grid" });
  const award = page.getByLabel("Scenario award");
  const trace = page.getByRole("region", { name: "Evaluation trace" });
  await expect(award).toHaveText("26×");
  await expect(grid.getByRole("button", { name: /, paying$/u })).toHaveCount(7);
  await trace.getByText("Line match details").click();
  await trace.getByRole("button", { name: /Line 2 · Diamond × 3/u }).click();
  await expect(grid.getByRole("button", { name: /, paying$/u })).toHaveCount(3);
  await expect(
    grid.getByRole("button", { name: "Reel 5, row 1, Diamond", exact: true }),
  ).toBeVisible();
  await expect(trace.getByText("3 positions · 1× · Paid")).toBeVisible();
  await page.getByRole("button", { name: "Paint Cherry", exact: true }).click();
  await grid
    .getByRole("button", { name: "Reel 3, row 1, Diamond, paying" })
    .click();
  await expect(award).toHaveText("25×");
  await page.getByRole("button", { name: "Reset grid" }).click();
  await expect(award).toHaveText("26×");

  const ruleset = page.getByRole("group", { name: "Win rules" });
  await ruleset.getByRole("button", { name: /Line wins/u }).click();
  const ruleInspector = await openUtilityPanel(page, "Inspector");
  await ruleInspector.getByLabel("Minimum matches").selectOption("4");
  await expect(
    ruleInspector.getByText("L4 25×", { exact: true }),
  ).toBeVisible();
  await expect(ruleInspector.getByText("25×", { exact: true })).toBeVisible();
  await closePhonePanelSheet(page);
  await expect(award).toHaveText("25×");
  await undoDraft(page);
  await expect(award).toHaveText("26×");

  const navInspector = await openUtilityPanel(page, "Inspector");
  await navInspector
    .getByRole("button", { name: /Edit 5 active lines/u })
    .click();
  await closePhonePanelSheet(page);
  await editor.getByRole("button", { name: "Line 4 enabled" }).click();
  await editor.getByRole("button", { name: "Disable", exact: true }).click();
  await editor.getByRole("button", { name: "Test in Win Rules →" }).click();
  await expect(award).toHaveText("1×");
  await expect(grid.getByRole("button", { name: /, paying$/u })).toHaveCount(3);
  await trace.getByText("Line match details").click();
  await expect(trace.getByRole("button", { name: /Line 4/u })).toHaveCount(0);
  await expect(
    page.getByText(/do not count toward seed quotas/u),
  ).toBeVisible();
  await undoDraft(page);
  await expect(award).toHaveText("26×");
  expect(generationRequests).toEqual([]);
});

test("composes grid and line awards and explains rejected overlap", async ({
  page,
}) => {
  const editor = await openPaths(page);
  await editor.getByRole("button", { name: "Test in Win Rules →" }).click();
  const scenario = page.getByRole("region", { name: "Painted scenario" });
  const award = scenario.getByLabel("Scenario award");
  await expect(award).toHaveText("26×");
  await scenario.getByText("Configure win rules", { exact: true }).click();
  await scenario.getByRole("button", { name: "Add rule", exact: true }).click();
  await scenario.getByText(/rule-2 · Scatter/u).click();
  const scatter = scenario
    .locator("details.studio-win-rule")
    .filter({ hasText: "rule-2 · Scatter" });
  const qualifiers = scatter.getByRole("group", { name: "Qualifying symbols" });
  for (const checkbox of await qualifiers.getByRole("checkbox").all()) {
    if (await checkbox.isChecked()) await checkbox.uncheck();
  }
  await qualifiers
    .getByRole("checkbox", { name: "Diamond", exact: true })
    .check();
  await scenario
    .getByRole("button", { name: "Apply win rules", exact: true })
    .click();
  await expect(award).toHaveText("31×");

  await scatter
    .getByRole("checkbox", { name: "Allow shared positions" })
    .uncheck();
  await expect(award).toHaveText("31×");
  await scenario
    .getByRole("button", { name: "Apply win rules", exact: true })
    .click();
  await expect(award).toHaveText("26×");
  const trace = scenario.getByRole("region", { name: "Evaluation trace" });
  await trace.getByText("Rule match details").click();
  await trace
    .getByRole("button", {
      name: /rule-2 · Diamond · 3 positions · 5× · Shares positions/u,
    })
    .click();
  await expect(scenario.locator('[data-rejected="true"]')).toHaveCount(3);

  await undoDraft(page);
  await expect(award).toHaveText("31×");
  await redoDraft(page);
  await expect(award).toHaveText("26×");
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const selectSource = async (value: "cyclic" | "independent") => {
    const panel = await openUtilityPanel(page, "Inspector");
    const sourceSelect = panel.getByLabel("Draw source");
    if (!(await sourceSelect.isVisible())) {
      await panel.getByText("Draw source", { exact: true }).click();
    }
    await sourceSelect.selectOption(value);
    return panel;
  };
  const sourcePanel = await selectSource("independent");
  const switchSource = page.getByRole("button", {
    name: "Apply weights and switch source",
  });
  if (await switchSource.isVisible()) {
    await closePhonePanelSheet(page);
    await page
      .getByRole("group", { name: "Set independent weights" })
      .getByLabel("Diamond weight")
      .fill("2");
    await switchSource.click();
    await openUtilityPanel(page, "Inspector");
  }
  await expect(sourcePanel.getByLabel("Draw source")).toHaveValue(
    "independent",
  );
  await closePhonePanelSheet(page);
  const weightedRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/studio/lines-scenario",
  );
  await page.getByRole("button", { name: "Win Rules", exact: true }).click();
  const weightedBody = (await weightedRequest).postData();
  expect(weightedBody).toContain('"evaluatorVersion":4');
  expect(weightedBody).toContain('"independentWeights"');
  await expect(award).toHaveText("26×");
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
});
