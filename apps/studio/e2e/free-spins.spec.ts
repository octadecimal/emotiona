import { expect, test } from "@playwright/test";

test("replays a final-spin retrigger and settles the five feature spins", async ({
  page,
}) => {
  await page.goto("/e2e/free-spins/");
  await page.getByRole("button", { name: "Replay seed 3" }).click();
  const player = page.getByRole("region", { name: "Selected round" });
  const stream = player.getByRole("listbox", { name: "Event stream" });
  await expect(player.getByRole("option", { name: /Spin starts/ })).toHaveCount(
    6,
  );
  const credits = stream.getByRole("option", { name: /Award ·/ });
  await expect(credits).toHaveText([
    /\(\+2×\)/,
    /\(\+1×\)/,
    /\(\+2×\)/,
    /\(\+3×\)/,
    /\(\+4×\)/,
    /\(\+5×\)/,
  ]);
  await stream.selectOption((await credits.nth(2).getAttribute("value")) ?? "");
  const remaining = player.getByLabel("spins-remaining", { exact: true });
  await expect(remaining).toHaveText("0");
  await expect(
    player.getByLabel("current-multiplier", { exact: true }),
  ).toHaveText("2");
  await expect(player.getByLabel("Award credited")).toHaveText("2×");
  await player.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    player.getByLabel("next-multiplier", { exact: true }),
  ).toHaveText("3");
  await player.getByRole("button", { name: "Next", exact: true }).click();
  await expect(remaining).toHaveText("3");
  const end = stream.getByRole("option", { name: /Round complete$/ });
  await stream.selectOption((await end.getAttribute("value")) ?? "");
  await expect(player.getByLabel("Round total")).toHaveText("17×");
  await expect(player.getByLabel("Mode")).toHaveText("base");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});

test("finishes immediately at the cap and returns no ledger on budget exhaustion", async ({
  page,
}) => {
  await page.goto("/e2e/free-spins/");
  await page.getByRole("button", { name: "Replay with 1.5× cap" }).click();
  const player = page.getByRole("region", { name: "Selected round" });
  const stream = player.getByRole("listbox", { name: "Event stream" });
  await expect(
    stream.getByRole("option", { name: /Feature entered/ }),
  ).toHaveCount(0);
  const cap = stream.getByRole("option", { name: /Round complete · Hard cap/ });
  await stream.selectOption((await cap.getAttribute("value")) ?? "");
  await expect(player.getByLabel("Round total")).toHaveText("1.5×");
  const response = page.waitForResponse((response) =>
    response.url().endsWith("/api/studio/seeded-round"),
  );
  await page.getByRole("button", { name: "Replay with 30 steps" }).click();
  const interrupted = await response;
  expect(interrupted.status()).toBe(422);
  expect(await interrupted.json()).toMatchObject({
    error: { code: "round_step_limit" },
  });
  await expect(page.getByRole("alert")).toHaveText(
    "Round interrupted at the step limit.",
  );
  await expect(player).toHaveCount(0);
});
