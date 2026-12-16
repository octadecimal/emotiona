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

  await page.getByLabel("Entry threshold").fill("15");
  await page.getByRole("button", { name: "Apply rule" }).click();
  await expect(page.getByRole("group", { name: "Game views" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Feature flow" })).toContainText(
    "15+ Star",
  );
  await page.getByRole("button", { name: "Rules", exact: true }).click();
  await expect(
    page.getByRole("list", { name: "Ordered feature rules" }),
  ).toContainText("15+ Star");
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
    6,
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
  ).toHaveText("3");

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(player).toHaveCount(0);
  await expect(hash).toHaveText(original ?? "");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(hash).toHaveText(changed ?? "");

  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await page
    .getByRole("list", { name: "Feature flow" })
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
