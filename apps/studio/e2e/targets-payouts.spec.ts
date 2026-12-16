import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import study from "../../../docs/solar-ridge/service/study.json" with { type: "json" };

const reference = study.find(({ name }) => name === "initial");
if (!reference) throw new Error("The Solar Ridge reference run is missing.");

const configure = (page: Page) =>
  page.getByRole("button", { name: "Configure payouts" });
const editor = (page: Page) =>
  page.getByRole("dialog", { name: "Configure payouts" });
const odds = (page: Page) =>
  editor(page).getByRole("textbox", { name: "100×+ draw odds" });
const generate = (page: Page) =>
  page.getByRole("button", { name: "Generate", exact: true });
const welcome = (page: Page) =>
  page.getByRole("heading", { name: /Welcome (to Emotiona Studio|back)/u });

async function openExample(page: Page) {
  await page.goto("/studio/0");
  await expect(welcome(page)).toBeVisible();
  await page.getByRole("button", { name: /Explore Solar Ridge/ }).click();
  await expect(generate(page)).toBeEnabled();
}

async function generateRun(page: Page) {
  const submitted = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === "/api/v1/runs" &&
      request.method() === "POST",
  );
  await generate(page).click();
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  return (await submitted).postData();
}

test("changes odds in the live editor, generates a separate run and reopens either submitted spec", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openExample(page);
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.030");
  await editor(page).getByRole("button", { name: "Apply" }).click();
  await expect(configure(page)).toBeFocused();
  expect(await generateRun(page)).toBe(JSON.stringify(reference.request.body));
  const picker = page.getByRole("combobox", { name: "Run" });
  const firstId = await picker.inputValue();
  const skip = page.getByRole("button", { name: "Skip to end" });
  await skip.click();
  await expect(page.getByRole("status")).toContainText(
    "Pool filled at draw 208,421",
  );

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Tighten budget" }).click();
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await expect(budget).toHaveValue("110000");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(budget).toHaveValue("500000");
  await expect(generate(page)).toBeEnabled();

  await configure(page).click();
  await odds(page).scrollIntoViewIfNeeded();
  await odds(page).press("Alt+ArrowDown");
  const slider = editor(page).getByRole("slider", { name: "100×+ draw odds" });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuetext", "0.030%");
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "0.031%");
  await expect(
    editor(page).getByRole("dialog", { name: "100×+ draw odds" }),
  ).toContainText("190,323");
  await slider.press("Escape");
  await expect(slider).toHaveCount(0);
  await expect(odds(page)).toBeFocused();
  await expect(odds(page)).toHaveValue("0.031");
  const apply = editor(page).getByRole("button", { name: "Apply" });
  await expect(apply).toBeInViewport();
  await apply.click();
  await expect(page.getByText(/100×\+ odds.*0\.030?%.*0\.031%/u)).toBeVisible();
  await expect(page.getByText(/0× odds.*auto-balanced/u)).toBeVisible();
  const updated = {
    ...reference.request.body,
    thresholds: [
      0.77599, 0.86999, 0.93099, 0.96899, 0.98599, 0.99499, 0.99859, 0.99969, 1,
    ],
  };
  expect(await generateRun(page)).toBe(JSON.stringify(updated));
  const updatedId = await picker.inputValue();
  expect(updatedId).not.toBe(firstId);
  await expect(picker.getByRole("option")).toHaveCount(2);
  await expect(picker.getByRole("option").nth(1)).toHaveText(
    "Example · Run 2 · 500,000 draws",
  );

  const editTargets = page.getByRole("button", {
    name: "Edit targets",
    exact: true,
  });
  await editTargets.click();
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.031");
  await page.keyboard.press("Escape");
  await picker.selectOption(firstId);
  await skip.click();
  await expect(page.getByRole("status")).toContainText(
    "Pool filled at draw 208,421",
  );
  await editTargets.click();
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.030");
});

test("keeps a personal game's applied and canceled drafts separate from Solar Ridge", async ({
  page,
}) => {
  await page.goto("/studio/0");
  await page.getByRole("button", { name: /Create your game/i }).click();
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Personal payout test");
  await name.press("Enter");
  await expect(generate(page)).toBeEnabled();
  await configure(page).click();
  const initialFocus = editor(page).getByRole("button", {
    name: "Use explicit quotas",
  });
  await expect(initialFocus).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    editor(page).getByRole("button", { name: "Apply" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(initialFocus).toBeFocused();

  await odds(page).scrollIntoViewIfNeeded();
  await odds(page).press("Alt+ArrowDown");
  const slider = editor(page).getByRole("slider", { name: "100×+ draw odds" });
  await slider.press("ArrowRight");
  await slider.press("Escape");
  await expect(odds(page)).toHaveValue("0.031");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expect(configure(page)).toBeFocused();
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.030");

  await initialFocus.click();
  const quota = editor(page).getByRole("textbox", {
    name: "<1× quota",
    exact: true,
  });
  await quota.fill("13870");
  await editor(page).getByRole("button", { name: "Apply" }).click();
  await expect(
    page.getByText("<1× quota 13,869 → 13,870", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("0× quota 70,000 → 69,999 (auto-balanced)", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("spinbutton", { name: "0× quota", exact: true }),
  ).toHaveValue("69999");
  await expect(page.getByRole("radio", { name: "Explicit" })).toBeChecked();
  await openExample(page);
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.030");
  await expect(
    editor(page).getByRole("button", { name: "Use explicit quotas" }),
  ).toBeEnabled();
});

test("returns to sign-in and drops the draft if an edited plan encounters session expiry", async ({
  page,
  context,
}) => {
  await openExample(page);
  await configure(page).click();
  await context.addCookies([
    {
      name: "__Host-emotiona_session",
      value: "A".repeat(43),
      domain: new URL(page.url()).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await odds(page).fill("0.031");
  await expect(page).toHaveURL(/\/sign-in\?expired=1&next=%2Fstudio%2F0$/u);
  await expect(editor(page)).toHaveCount(0);
  await page.getByLabel("Username").fill("studio-member");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(welcome(page)).toBeVisible();
  await page.getByRole("button", { name: /Explore Solar Ridge/ }).click();
  await configure(page).click();
  await expect(odds(page)).toHaveValue("0.030");
});

test("shows all entered odds and quota digits at 320px and 375px with a scrollbar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openExample(page);
  await configure(page).click();
  await page.addStyleTag({
    content: ".payout-dialog-scroll::-webkit-scrollbar { width: 17px; }",
  });
  await odds(page).fill("0.031");
  await expect(
    editor(page).getByRole("textbox", { name: "0× draw odds", exact: true }),
  ).toHaveValue("77.599");
  await editor(page)
    .getByRole("button", { name: "Use explicit quotas" })
    .click();
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 640 });
    const clipped = await editor(page)
      .getByRole("textbox")
      .evaluateAll((fields) =>
        fields.flatMap((field) => {
          if (!(field instanceof HTMLInputElement)) return [];
          return field.scrollWidth > field.clientWidth
            ? [field.getAttribute("aria-label")]
            : [];
        }),
      );
    expect(clipped).toEqual([]);
    await expect(
      editor(page).getByRole("button", { name: "Apply" }),
    ).toBeInViewport();
  }
});
