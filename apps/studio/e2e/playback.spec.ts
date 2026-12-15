import { expect, test } from "@playwright/test";
import { expectStaticLandscape } from "./landscape-assertions";

test("reconstructs a small trace with keyboard milestones and native seeking", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/playback/");
  await expectStaticLandscape(page.locator(".workspace-frame"));
  await page
    .getByLabel("Example run")
    .selectOption({ label: "Small trace · 6 draws" });

  const slider = page.getByRole("slider", { name: "Candidate draw" });
  const next = page.getByRole("button", { name: "Next event" });
  await expect(slider).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Resume" })).toBeEnabled();
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(slider).toHaveValue("2");
  await expect(page.getByRole("status")).toContainText("first quota");
  await page.keyboard.press("Enter");
  await expect(slider).toHaveValue("3");
  await expect(page.getByText("Kept − raw −33.33 pp")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(slider).toHaveValue("4");
  await expect(page.getByRole("status")).toContainText("Pool filled at draw 4");

  const firstFill = page.getByRole("button", { name: "Draw 2 2× fills first" });
  await firstFill.focus();
  await page.keyboard.press("Enter");
  await expect(slider).toHaveValue("2");
  await expect(page.getByRole("button", { name: /Pool filled/ })).toHaveCount(
    0,
  );
  await slider.press("ArrowLeft");
  await expect(slider).toHaveValue("1");
  await expect(page.getByText("Seed #100 · 0×")).toBeVisible();
  await page.getByText("Running RTP data", { exact: true }).click();
  await expect(
    page.getByRole("table", {
      name: "Plotted draws through the current cursor",
    }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: "1 0.00% 0.00%" })).toBeVisible();
});

test("pauses running playback and can skip or resume from the current cursor", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.goto("/e2e/playback/");
  const slider = page.getByRole("slider", { name: "Candidate draw" });
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Pause" }).click();
  const paused = await slider.inputValue();
  await page.clock.runFor(1000);
  await expect(slider).toHaveValue(paused);
  await page.getByLabel("Playback speed").selectOption("4");
  await page.getByRole("button", { name: "Resume" }).click();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(Number(paused));
  await page.getByRole("button", { name: "Skip to end" }).click();
  await expect(slider).toHaveValue("500000");
  await expect(page.getByRole("status")).toContainText(
    "Pool filled at draw 208,421",
  );
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  await expect(page.getByRole("status")).toContainText("At the start");
});

test("seeks to draw 132,000 and recovers a short Solar Ridge example", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/playback/");
  const slider = page.getByRole("slider", { name: "Candidate draw" });
  const exactDraw = page.getByRole("textbox", { name: "Go to draw" });
  await expect(slider).toHaveValue("0");
  await exactDraw.fill("132000");
  expect(await exactDraw.evaluate((input) => input.scrollWidth)).toBe(
    await exactDraw.evaluate((input) => input.clientWidth),
  );
  await exactDraw.press("Enter");
  await expect(slider).toHaveValue("132000");
  await expect(exactDraw).toHaveValue("132,000");
  await expect(page.getByText("Raw 73.87%")).toBeVisible();
  await expect(page.getByText("Kept 92.45%")).toBeVisible();
  await expect(page.getByText("Kept − raw +18.58 pp")).toBeVisible();
  await expect(page.getByText("6 of 9 filled")).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip to end" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );

  await page
    .getByLabel("Example run")
    .selectOption({ label: "Tighter budget · 110,000 draws" });
  await expect(slider).toHaveValue("0");
  await page.getByRole("button", { name: "Skip to end" }).click();
  await expect(page.getByRole("status")).toContainText("5,442 seeds missing");
  await expect(
    page.getByRole("list", { name: "Bucket deficits" }).getByRole("listitem"),
  ).toHaveCount(7);
  await page.getByRole("button", { name: "Edit targets" }).click();
  await expect(
    page.getByRole("heading", { name: "Candidate budget" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Use 500,000 draws" }).click();
  await expect(slider).toHaveValue("0");
  await expect(slider).toHaveAttribute("max", "500000");
});
