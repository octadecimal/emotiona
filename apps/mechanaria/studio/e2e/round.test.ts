import { expect, test, type Page } from "@playwright/test";

const rounds = [
  { title: "Two lines win", steps: 12 },
  { title: "Nothing wins", steps: 10 },
];

const scrubber = (page: Page) =>
  page.getByRole("slider", { name: "Scrub through the recorded round" });

/** The step that the preview, the scrubber, the marks and the details are all at. */
async function expectStep(page: Page, step: number, steps: number) {
  await expect(scrubber(page)).toHaveValue(String(step));
  await expect(page.getByText(`Step ${step} of ${steps}`)).toBeVisible();
  await expect(
    page.locator('[aria-current="step"]').getByText(/.+/),
  ).toBeVisible();
  await expect(
    page.getByText(new RegExp(`^Step ${step}( · Base game · .+)?$`)),
  ).toBeVisible();
}

async function cells(page: Page, row: string) {
  const texts = await page
    .getByRole("table", { name: "Game model" })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: row }) })
    .getByRole("cell")
    .allTextContents();
  return texts.map((text) => text.replace(", behind settled", ""));
}

for (const { title, steps } of rounds) {
  test(`each step of "${title}" is reached by button, key and drag`, async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Recorded round" })
      .selectOption({ label: title });
    await expect(page.getByText(`Step 0 of ${steps}`)).toBeVisible();
    const marks = page
      .getByRole("group", { name: "Events of the round" })
      .getByRole("button");
    await expect(marks).toHaveCount(steps + 1);

    for (let step = 1; step <= steps; step += 1) {
      await page.getByRole("button", { name: "Next event" }).click();
      await expectStep(page, step, steps);
    }
    for (let step = steps - 1; step >= 0; step -= 1) {
      await page.getByRole("button", { name: "Previous event" }).click();
      await expectStep(page, step, steps);
    }
    await scrubber(page).focus();
    for (let step = 1; step <= steps; step += 1) {
      await page.keyboard.press("ArrowRight");
      await expectStep(page, step, steps);
    }
    await page.keyboard.press("Home");
    await expectStep(page, 0, steps);
    await page.keyboard.press("End");
    await expectStep(page, steps, steps);
    await expect(scrubber(page)).toBeFocused();

    const box = await scrubber(page).boundingBox();
    if (!box) throw new Error("The scrubber is not on the page.");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width - 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 1, y, { steps: 60 });
    await page.mouse.up();
    await expectStep(page, 0, steps);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 1, y, { steps: 60 });
    await page.mouse.up();
    await expectStep(page, steps, steps);
  });
}

test("the winning round plays to its end, where shown equals settled", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByText("Step 0 of 12")).toBeVisible();
  await expect
    .poll(() => cells(page, "Settled"))
    .not.toEqual(await cells(page, "Shown"));

  await page.getByRole("button", { name: "Play round" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play round" })).toBeVisible({
    timeout: 60_000,
  });

  await expectStep(page, 12, 12);
  await expect(page.getByText(/The round is over/)).toBeVisible();
  const settled = await cells(page, "Settled");
  expect(settled.length).toBeGreaterThan(0);
  expect(await cells(page, "Shown")).toEqual(settled);
  expect(errors).toEqual([]);
});
