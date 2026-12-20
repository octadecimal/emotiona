import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { redoDraft, saveDraft, undoDraft } from "./studio-panels";

test("edits, undoes, and reopens the member's maximum return policy", async ({
  page,
}) => {
  const name = `Maximum return ${randomUUID().slice(0, 8)}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const targets = page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Targets", exact: true });
  await targets.click();
  const tools = page.getByRole("dialog", {
    name: "Maximum return",
    exact: true,
  });
  const openPolicy = async () => {
    await page.getByRole("button", { name: "Tools", exact: true }).click();
    await page
      .getByRole("button", { name: "Maximum return policy", exact: true })
      .click();
  };
  const closePolicy = () => tools.getByRole("button", { name: "Done" }).click();
  await openPolicy();
  const policy = tools.getByLabel("Maximum return policy", { exact: true });
  await expect(policy).toHaveValue("hard-stop");
  await policy.selectOption("capped-continuation");
  await expect(policy).toHaveAccessibleDescription(/zero additional credit/u);
  await policy.selectOption("natural-limit");
  await expect(policy).toHaveAccessibleDescription(
    /requires mathematical evidence/u,
  );
  await policy.selectOption("pool-exclusion");
  await expect(policy).toHaveAccessibleDescription(/Exclude the entire seed/u);

  await closePolicy();
  await undoDraft(page);
  await openPolicy();
  await expect(policy).toHaveValue("natural-limit");
  await closePolicy();
  await redoDraft(page);
  await openPolicy();
  await expect(policy).toHaveValue("pool-exclusion");
  await closePolicy();
  await saveDraft(page, name);
  const link = page.url();
  expect(new URL(link).searchParams.get("studio-draft")).toBeTruthy();
  await page.goto(link);
  await targets.click();
  await openPolicy();
  await expect(policy).toHaveValue("pool-exclusion");
  await closePolicy();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );

  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Game", exact: true })
    .click();
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  const hash = page.getByLabel("Math hash");
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/u);
  const expectedId = await hash.textContent();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  const replay = page.waitForResponse((response) =>
    response.url().endsWith("/api/studio/seeded-round"),
  );
  await page.getByRole("button", { name: "Run seeded round" }).click();
  const response = await replay;
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    evaluatorVersion: 8,
    snapshotId: expectedId,
    maximumReturn: { policy: { version: 1, kind: "pool-exclusion" } },
  });
  const player = page.getByRole("region", { name: "Natural round" });
  const end = player.getByRole("option", {
    name: "Round complete",
    exact: false,
  });
  await player
    .getByRole("listbox", { name: "Event stream" })
    .selectOption((await end.getAttribute("value")) ?? "");
  await expect(player.getByLabel("Maximum return policy")).toHaveText(
    "Pool exclusion",
  );

  await page.route(
    "**/api/studio/seeded-round",
    async (route) => {
      const response = await route.fetch();
      const data = (await response.json()) as { rules: { cap: string } };
      data.rules.cap = "1";
      await route.fulfill({ response, json: data });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Run seeded round" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    /requested maximum return policy/u,
  );

  const force = page.getByRole("button", {
    name: "Force final-spin retrigger",
  });
  const scenario = page.getByRole("region", { name: "Test scenario" });
  await force.click();
  await expect(scenario).toBeVisible();
  const forcedEnd = scenario.getByRole("option", { name: /Round complete/u });
  await scenario
    .getByRole("listbox", { name: "Event stream" })
    .selectOption((await forcedEnd.getAttribute("value")) ?? "");
  await expect(scenario.getByLabel("Maximum return policy")).toHaveText(
    "Pool exclusion",
  );
  await expect(scenario.getByLabel("Pool eligibility")).toHaveCount(0);
  await page.route(
    "**/api/studio/feature-test",
    async (route) => {
      const response = await route.fetch();
      const data = (await response.json()) as Record<string, unknown>;
      delete data.maximumReturn;
      await route.fulfill({ response, json: data });
    },
    { times: 1 },
  );
  await force.click();
  await expect(page.getByRole("alert")).toHaveText(
    /requested maximum return policy/u,
  );
  await expect(scenario).toHaveCount(0);
});
