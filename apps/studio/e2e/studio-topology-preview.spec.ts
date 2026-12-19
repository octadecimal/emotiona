import { expect, test } from "@playwright/test";
import { readPlayback } from "../src/round-player/source";
import { redoDraft, undoDraft } from "./studio-panels";

test("a member authors bounded ways, overlapping patterns and diagonal clusters", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Win Rules", exact: true }).click();

  const award = page.getByLabel("Scenario award");
  await expect(award).toHaveText("26×");
  await page.getByText("Configure win rules", { exact: true }).click();
  await page.getByRole("button", { name: "Enable custom layout" }).click();
  await page.getByLabel("Reel 2 rows").selectOption("2");
  await page.getByRole("button", { name: "Layout reel 3, row 3" }).click();
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await expect(
    page.getByRole("img", { name: "Inactive reel 3, row 3" }),
  ).toBeVisible();
  await expect(award).toHaveText("1×");
  await undoDraft(page);
  await expect(award).toHaveText("26×");
  await redoDraft(page);
  await expect(award).toHaveText("1×");

  await page.getByText("rule-1 · Line", { exact: true }).click();
  await page.getByLabel("Match type").selectOption("ways");
  const shared = page.getByLabel("Allow shared positions");
  const warning = page.getByText(/Ways that reuse a paying cell/u);
  await shared.uncheck();
  await expect(warning).toBeVisible();
  await shared.check();
  await expect(warning).toBeHidden();
  const diamondOnly = async () => {
    const qualifying = page.getByRole("group", {
      name: "Qualifying symbols",
      exact: true,
    });
    await qualifying.getByLabel("Cherry", { exact: true }).uncheck();
    await qualifying.getByLabel("Diamond", { exact: true }).check();
  };
  await diamondOnly();
  await expect(page.getByText(/Candidate budget · 12 \/ 4,000/)).toBeVisible();
  const scenario = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/studio/lines-scenario" &&
      response.ok(),
  );
  await page.getByRole("button", { name: "Apply win rules" }).click();
  const response = await scenario;
  expect(response.request().postData()).toContain('"evaluatorVersion":6');
  expect(await response.text()).toContain('"kind":"manual-scenario"');
  const { draft } = response.request().postDataJSON() as { draft: unknown };
  const seeded = await page.request.post("/api/studio/seeded-round", {
    headers: { Origin: new URL(response.url()).origin },
    data: {
      draft,
      seed: Array.from({ length: 32 }, () => 0),
      rules: { stepLimit: 4096, cap: null },
    },
  });
  expect(seeded.ok()).toBe(true);
  const round: unknown = await seeded.json();
  expect(round).toMatchObject({ evaluatorVersion: 6 });
  const playback = readPlayback({
    kind: "selected",
    protocol: "seeded-v1",
    round,
  });
  expect(playback.events.at(-1)?.payload).toEqual({
    kind: "round-completed",
    reason: "finished",
  });
  await expect(award).toHaveText("10×");
  await expect(
    page.getByRole("img", { name: "Inactive reel 3, row 3" }),
  ).toBeVisible();
  await undoDraft(page);
  await expect(award).toHaveText("1×");
  await redoDraft(page);
  await expect(award).toHaveText("10×");

  await page.getByLabel("Match type").selectOption("pattern");
  await diamondOnly();
  for (const cell of ["1, row 1", "2, row 1", "3, row 1"])
    await page.getByRole("button", { name: "Pattern 1 reel " + cell }).click();
  await page.getByRole("button", { name: "Add pattern", exact: true }).click();
  for (const cell of ["1, row 1", "2, row 2", "3, row 1"])
    await page.getByRole("button", { name: "Pattern 2 reel " + cell }).click();
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await expect(
    page.getByRole("button", { name: "Apply win rules" }),
  ).toBeDisabled();
  await expect(award).toHaveText("10×");
  await page.getByLabel("Allow shared positions").uncheck();
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await expect(award).toHaveText("5×");
  await page.getByText("Rule match details", { exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: /Shares positions with a higher-ranked win/,
    }),
  ).toBeVisible();

  await page.getByLabel("Match type").selectOption("cluster");
  await diamondOnly();
  await page.getByLabel("Minimum matches").fill("2");
  await page
    .getByRole("spinbutton", { name: "Award count", exact: true })
    .fill("2");
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await page.getByRole("button", { name: "Paint Cherry" }).click();
  const grid = page.getByRole("group", { name: "Scenario grid" });
  for (const cell of ["2, row 1", "3, row 1", "4, row 2", "5, row 1"])
    await grid
      .getByRole("button", { name: new RegExp("Reel " + cell + ", Diamond") })
      .click();
  await expect(award).toHaveText("0×");
  await page.getByLabel("Cluster adjacency").selectOption("diagonal");
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await expect(award).toHaveText("5×");
  await expect(
    grid.getByRole("button", { name: "Reel 2, row 2, Diamond, paying" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});
