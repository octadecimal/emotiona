import { expect, test } from "@playwright/test";
import { readSeededLedger } from "../src/round-contract/seeded";

test("authors, tests and reopens a Free Spins definition", async ({ page }) => {
  await page.goto("/?studio-preview=game");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();

  const hash = page.getByLabel("Math hash");
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
  const original = await hash.textContent();

  await page.getByRole("button", { name: "Rules", exact: true }).click();
  const rules = page.getByRole("list", { name: "Ordered feature rules" });
  await expect(rules.getByRole("heading", { level: 3 })).toHaveText([
    "After paid spin",
    "Start free spin",
    "After free-spin evaluation",
    "After multiplier advances",
    "After retrigger check",
  ]);
  await rules.getByLabel("Entry threshold").fill("15");
  await rules.getByLabel("Extra spins").fill("4");
  await rules.getByLabel("Increase per spin").fill("2");
  await page.getByRole("button", { name: "Apply feature rules" }).click();
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  const flow = page.getByRole("group", { name: "Feature flow" });
  await expect(flow).toContainText("15+ Star");
  await flow.getByRole("button", { name: /Entry trigger/ }).click();
  await expect(page.getByLabel("Entry threshold")).toHaveValue("15");
  await expect(hash).not.toHaveText(original ?? "");
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
  const changed = await hash.textContent();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByText(/Entry needs 15 Star/)).toBeVisible();

  const natural = page.waitForResponse((response) =>
    response.url().endsWith("/api/studio/seeded-round"),
  );
  await page.getByRole("button", { name: "Run seeded round" }).click();
  const naturalResponse = await natural;
  expect(naturalResponse.ok()).toBe(true);
  const naturalRound: unknown = await naturalResponse.json();
  expect(naturalRound).toMatchObject({
    evaluatorVersion: 5,
    snapshotId: changed,
  });
  expect(
    readSeededLedger(naturalRound).some(
      ({ payload }) => payload.kind === "feature-entered",
    ),
  ).toBe(false);
  await expect(
    page.getByRole("region", { name: "Natural round" }),
  ).toBeVisible();

  const forced = page.waitForResponse((response) =>
    response.url().endsWith("/api/studio/feature-test"),
  );
  await page
    .getByRole("button", { name: "Force final-spin retrigger" })
    .click();
  const forcedResponse = await forced;
  expect(forcedResponse.ok()).toBe(true);
  const forcedRound: unknown = await forcedResponse.json();
  expect(forcedRound).toMatchObject({ kind: "forced-final-spin" });
  expect(() => readSeededLedger(forcedRound)).toThrow();
  const player = page.getByRole("region", { name: "Test scenario" });
  const stream = player.getByRole("listbox", { name: "Event stream" });
  await expect(stream.getByRole("option", { name: /Spin starts/ })).toHaveCount(
    7,
  );
  const event = stream.getByRole("option", { name: /spins-remaining/ });
  await stream.selectOption((await event.nth(2).getAttribute("value")) ?? "");
  await expect(
    player.getByLabel("spins-remaining", { exact: true }),
  ).toHaveText("0");
  const retrigger = event.nth(3);
  await stream.selectOption((await retrigger.getAttribute("value")) ?? "");
  await expect(
    player.getByLabel("spins-remaining", { exact: true }),
  ).toHaveText("4");
  await expect(
    player.getByLabel("current-multiplier", { exact: true }),
  ).toHaveText("3");
  await expect(
    player.getByLabel("next-multiplier", { exact: true }),
  ).toHaveText("5");

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(player).toHaveCount(0);
  await expect(hash).toHaveText(original ?? "");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(hash).toHaveText(changed ?? "");

  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Free Spins/ })
    .click();
  await page
    .getByRole("button", { name: "Override with cell weights" })
    .click();
  await expect(
    page.getByText("Feature override · Independent cell weights"),
  ).toBeVisible();
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
  await expect(hash).not.toHaveText(changed ?? "");
  await page.getByLabel("Star", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Apply weights" }).click();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  const weighted = page.waitForResponse((response) =>
    response.url().endsWith("/api/studio/feature-test"),
  );
  await page
    .getByRole("button", { name: "Force final-spin retrigger" })
    .click();
  const weightedResponse = await weighted;
  expect(weightedResponse.ok()).toBe(true);
  expect(await weightedResponse.json()).toMatchObject({
    events: expect.arrayContaining([
      expect.objectContaining({
        modePath: ["base"],
        payload: expect.objectContaining({ kind: "grid-revealed" }),
      }),
      expect.objectContaining({
        modePath: ["base", "free-spins"],
        payload: expect.objectContaining({ kind: "cells-revealed" }),
      }),
    ]),
  });
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await page.getByRole("button", { name: "Restore inheritance" }).click();
  await expect(hash).toHaveText(changed ?? "");

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  await page.getByLabel("Draft name").fill("Free Spins demo");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await expect(hash).toHaveText(changed ?? "");

  await page.getByRole("button", { name: "Optimize", exact: true }).click();
  await expect(
    page.getByText(/Optimization is unavailable with Free Spins/),
  ).toBeVisible();
});

test("disabling Free Spins preserves explicitly authored classic Win Rules", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const features = page.getByRole("button", { name: "Features", exact: true });
  const enable = page.getByRole("button", { name: "Enable Free Spins" });
  const disable = page.getByRole("button", { name: "Disable Free Spins" });
  const fit = page.getByRole("button", { name: "Run comparison" });
  const open = (stage: string) =>
    page.getByRole("button", { name: stage, exact: true }).click();

  await features.click();
  const identity = page.getByLabel("Math hash");
  await expect(identity).toHaveText(/^[0-9a-f]{64}$/);
  const original = await identity.textContent();
  await enable.click();
  await disable.click();
  await expect(page.getByLabel("Math hash")).toHaveText(original ?? "");
  await open("Optimize");
  await expect(fit).toBeEnabled();

  await open("Game");
  await open("Win Rules");
  await page.getByText("Configure win rules", { exact: true }).click();
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await features.click();
  await enable.click();
  await disable.click();
  await open("Optimize");
  await expect(fit).toBeDisabled();
});

test("adopts feature and payout revisions without losing Win Rules ownership", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const features = page.getByRole("button", { name: "Features", exact: true });
  const enable = page.getByRole("button", { name: "Enable Free Spins" });
  const disable = page.getByRole("button", { name: "Disable Free Spins" });
  const hash = page.getByLabel("Math hash");
  const saved = page.getByText("Draft saved", { exact: true });

  async function identity() {
    await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
    return hash.textContent();
  }

  async function nameRevision(name: string) {
    await expect(saved).toBeVisible();
    await page.getByLabel("Revision name").fill(name);
    await page.getByRole("button", { name: "Name revision" }).click();
    await expect(
      page
        .getByRole("combobox", { name: "Revision", exact: true })
        .locator("option")
        .filter({ hasText: name }),
    ).toBeAttached();
  }

  async function compare(name: string) {
    await page
      .getByRole("combobox", { name: "Revision", exact: true })
      .selectOption({ label: name });
    await page
      .getByRole("button", { name: "Compare with current draft" })
      .click();
    const group = page.getByRole("group", {
      name: `Compare ${name} with current draft`,
    });
    await expect(group).toBeVisible();
    return {
      payouts: group.getByLabel("Paytable and win rules · Changed"),
      feature: group.getByLabel("Free Spins · Changed"),
      adopt: group.getByRole("button", { name: "Adopt selected changes" }),
    };
  }

  await features.click();
  const baseHash = await identity();
  await page.getByLabel("Draft name").fill("History Win Rules ownership");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(saved).toBeVisible();
  await page.getByRole("button", { name: "Saved history" }).click();
  await nameRevision("Base");

  await enable.click();
  const enabledHash = await identity();
  await nameRevision("Automatic");
  let comparison = await compare("Base");
  await comparison.payouts.check();
  await comparison.adopt.click();
  await expect(page.getByRole("alert")).toContainText("Also adopt Free Spins");
  await expect(hash).toHaveText(enabledHash ?? "");
  await comparison.payouts.uncheck();
  await comparison.feature.check();
  await comparison.adopt.click();
  await expect(hash).toHaveText(baseHash ?? "");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(hash).toHaveText(enabledHash ?? "");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(hash).toHaveText(baseHash ?? "");

  await page.getByRole("button", { name: "Win Rules", exact: true }).click();
  await page.getByText("Configure win rules", { exact: true }).click();
  await page.getByRole("button", { name: "Apply win rules" }).click();
  await features.click();
  const explicitHash = await identity();
  expect(explicitHash).not.toBe(baseHash);
  await nameRevision("Explicit");

  comparison = await compare("Automatic");
  await comparison.feature.check();
  await comparison.adopt.click();
  await expect(hash).toHaveText(enabledHash ?? "");
  await disable.click();
  await expect(hash).toHaveText(explicitHash ?? "");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(hash).toHaveText(enabledHash ?? "");

  comparison = await compare("Automatic");
  await comparison.payouts.check();
  await comparison.feature.check();
  await comparison.adopt.click();
  await expect(hash).toHaveText(enabledHash ?? "");
  await disable.click();
  await expect(hash).toHaveText(baseHash ?? "");
  await page.getByRole("button", { name: "Undo", exact: true }).click();

  comparison = await compare("Explicit");
  await comparison.payouts.check();
  await comparison.adopt.click();
  await expect(hash).toHaveText(enabledHash ?? "");
  comparison = await compare("Base");
  await comparison.feature.check();
  await comparison.adopt.click();
  await expect(hash).toHaveText(explicitHash ?? "");
});
