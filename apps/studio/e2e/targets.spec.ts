import { expect, test } from "@playwright/test";

test("plans and generates recorded fitted and explicit scenarios", async ({
  page,
}) => {
  await page.goto("/targets.html");
  await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
  await expect(page.getByText("Example", { exact: true })).toBeVisible();
  await expect(page.getByText(/reloading or closing/i)).toBeVisible();
  await expect(page.getByText("50%", { exact: true })).toBeVisible();

  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await page.getByRole("radio", { name: "Explicit" }).check();
  await expect(
    page.getByRole("spinbutton", { name: "0× quota", exact: true }),
  ).toHaveValue("2");
  await expect(page.getByText("4 of 4 seeds")).toBeVisible();
  await generate.click();
  await expect(
    page.getByText(/last generated run retained 4 seeds.*draw 5/i),
  ).toBeVisible();

  await page
    .getByRole("combobox", { name: "Preview scenario" })
    .selectOption("budget-below-pool");
  await expect(
    page.getByText(/each draw can add at most one retained seed/i),
  ).toBeVisible();
  await expect(page.getByText("133.333%", { exact: true })).toBeVisible();
  await generate.click();
  await expect(
    page.getByText(/last generated run retained 3 of 4 seeds/i),
  ).toBeVisible();

  await page
    .getByRole("combobox", { name: "Preview scenario" })
    .selectOption("infeasible-targets");
  await expect(page.getByRole("alert")).toHaveText(
    /raise rtp or lower the hit target/i,
  );
  await expect(generate).toBeDisabled();
});

test("explains unmatched preview settings and resets them", async ({
  page,
}) => {
  await page.goto("/targets.html");
  const seed = page.getByRole("spinbutton", { name: "Starting seed" });
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await seed.fill("33");
  await expect(page.getByRole("alert")).toHaveText(
    /no recorded plan.*reset the example/i,
  );
  await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
  await expect(generate).toBeDisabled();
  await page.getByRole("button", { name: "Reset example" }).click();
  await expect(seed).toHaveValue("0");
  await expect(generate).toBeEnabled();

  await page
    .getByRole("combobox", { name: "Preview scenario" })
    .selectOption("fixed-plan");
  await expect(page.getByRole("radio", { name: "Explicit" })).toBeChecked();
  await expect(
    page.getByRole("spinbutton", { name: "<1× quota", exact: true }),
  ).toHaveValue("3");
  await generate.click();
  await expect(page.getByRole("alert")).toHaveText(
    /no recorded run.*choose another scenario/i,
  );
  await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
});

test("keeps the sheet keyboard operable and static with reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/targets.html");
  const radio = page.getByRole("radio", { name: "Fitted" });
  const explicit = page.getByRole("radio", { name: "Explicit" });
  const zeroQuota = page.getByRole("spinbutton", {
    name: "0× quota",
    exact: true,
  });
  const generate = page.getByRole("button", { name: "Generate", exact: true });

  await radio.focus();
  await page.keyboard.press("ArrowRight");
  await expect(explicit).toBeFocused();
  await expect(explicit).toBeChecked();
  await expect(page.locator(".targets-mode input:checked + span")).toHaveCSS(
    "outline-style",
    "solid",
  );
  await page.keyboard.press("Tab");
  await expect(zeroQuota).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1");
  await expect(page.getByRole("alert")).toHaveText(/total matches/i);
  await expect(generate).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("2");
  await expect(generate).toBeEnabled();

  for (let remaining = 0; remaining < 9; remaining++)
    await page.keyboard.press("Tab");
  await expect(generate).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/last generated run retained 4 seeds/i),
  ).toBeVisible();
  await expect(page.locator(".targets-mode input:checked + span")).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(page.locator(".targets-mode input:checked + span")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
});
