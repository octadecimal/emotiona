import { expect, test } from "@playwright/test";

test("authors ordered grid actions, replays a real round and reopens the same math", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  const open = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const hash = page.getByLabel("Math hash");
  await open("Features");
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
  const original = await hash.textContent();
  await open("Enable Grid Effects");
  await expect(
    page.getByRole("list", { name: "Grid effect flow" }),
  ).toContainText("Hold sticky cells");
  await open("Rules");
  await open("Add action");
  const second = page.getByRole("group", { name: "2. Mystery replacement" });
  await second
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("collect");
  await second
    .getByRole("combobox", { name: "Select cells", exact: true })
    .selectOption("symbol");
  await second
    .getByRole("combobox", { name: "Matching symbol", exact: true })
    .selectOption("cherry");
  await second.getByRole("button", { name: "Apply action" }).click();
  await expect(
    page.getByRole("group", { name: "2. Collect weighted coins" }),
  ).toBeVisible();
  await expect(hash).toHaveText(/^[0-9a-f]{64}$/);
  const configured = await hash.textContent();
  await open("Move action 2 up");
  await expect(
    page.getByRole("group", { name: "1. Collect weighted coins" }),
  ).toBeVisible();
  await open("Undo");
  await expect(hash).toHaveText(configured ?? "");
  await open("Redo");
  await expect(
    page.getByRole("group", { name: "1. Collect weighted coins" }),
  ).toBeVisible();
  await open("Undo");

  await open("Test");
  await open("Run seeded round");
  await expect(
    page.getByRole("heading", { name: "Natural round" }),
  ).toBeVisible();
  const events = page.getByLabel("Event stream");
  const respin = events
    .locator("option")
    .filter({ hasText: "Grid action · respin" })
    .first();
  await events.selectOption((await respin.getAttribute("value")) ?? "");
  await expect(
    page.getByRole("table", { name: "Grid before action" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Visible grid" })
      .getByRole("cell", { name: /held cell/ }),
  ).toHaveCount(1);

  await open("Run forced grid");
  await expect(
    page.getByRole("heading", { name: "Test scenario" }),
  ).toBeVisible();
  const forced = events
    .locator("option")
    .filter({ hasText: "Grid action · forced-grid" });
  await events.selectOption((await forced.getAttribute("value")) ?? "");
  await expect(page.getByText("Forced grid", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

  const stages = page.getByRole("navigation", { name: "Studio stages" });
  await stages.getByRole("button", { name: "Targets", exact: true }).click();
  await page
    .getByLabel("Maximum return policy")
    .selectOption("capped-continuation");
  await stages.getByRole("button", { name: "Game", exact: true }).click();
  await open("Features");
  await open("Test");
  const scenario = page.getByRole("region", { name: "Test scenario" });
  await open("Run forced grid");
  const completion = scenario.getByRole("option", { name: /Round complete/u });
  await scenario
    .getByLabel("Event stream")
    .selectOption((await completion.getAttribute("value")) ?? "");
  await expect(scenario.getByLabel("Maximum return policy")).toHaveText(
    "Capped continuation",
  );
  await expect(scenario.getByLabel("Pool eligibility")).toHaveCount(0);
  await open("Undo");
  await expect(hash).toHaveText(configured ?? "");

  await page.getByLabel("Draft name").fill("Grid effects fixture");
  await open("Save draft");
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.reload();
  await open("Features");
  await expect(hash).toHaveText(configured ?? "");
  await open("Disable Grid Effects");
  await expect(hash).toHaveText(original ?? "");
});

test("reports an exhausted authored cascade without offering a replay", async ({
  page,
}) => {
  await page.goto("/?studio-preview=game");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Try Studio preview");
  await click("Start 5×3 Lines");
  await click("Features");
  await click("Enable Grid Effects");
  await click("Rules");
  await page.getByLabel("Repeat behavior").selectOption("cascade");
  await page.getByLabel("Repeat limit").fill("1");
  for (const name of ["Lemon", "Bell", "Star", "Diamond", "Seven"])
    await page.getByLabel(`${name} weight`, { exact: true }).fill("0");
  await click("Apply repeat and weights");
  await click("Test");
  await page.getByLabel("Forced grid symbol").selectOption("cherry");
  await click("Run forced grid");
  await expect(page.getByRole("alert")).toContainText(
    "winning cells at its repeat limit",
  );
  await expect(page.getByLabel("Event stream")).toHaveCount(0);
});
