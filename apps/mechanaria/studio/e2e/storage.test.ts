import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// Tests that write to the same disposable server copy run in order.
test.describe.configure({ mode: "default" });

// What only a browser shows: that it names the page as the origin of a save.
test("a page of the studio saves the game's file, and sees another page's change", async ({
  context,
}) => {
  const [first, second] = [await context.newPage(), await context.newPage()];
  for (const page of [first, second]) {
    await page.goto("/e2e/pages/storage.html");
    await expect(page.getByRole("status")).toHaveText("opened");
  }

  const save = { name: "Save" };
  await first.getByRole("button", save).click();
  await expect(first.getByRole("status")).toHaveText("saved: Tried!");
  await first.getByRole("button", save).click();
  await expect(first.getByRole("status")).toHaveText("saved: Tried!!");

  await second.getByRole("button", save).click();
  await expect(second.getByRole("status")).toHaveText(
    "changed-on-disk: Tried!!",
  );
});

const shell = "/e2e/pages/shell.html";
const stagger = (page: Page) =>
  page.getByRole("textbox", { name: "Reel stagger" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const status = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: new RegExp(`^${text}$`) });

async function setStagger(page: Page, value: string) {
  await stagger(page).fill(value);
  await button(page, "Apply stagger").click();
  await expect(stagger(page)).toHaveValue(value);
}

test("undo, redo and save work from the top bar and keyboard", async ({
  page,
}) => {
  await page.goto(shell);
  await expect(status(page, "Saved")).toBeVisible();
  await expect(stagger(page)).toHaveValue("140");
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeDisabled();
  await expect(button(page, "Save")).toBeDisabled();

  await setStagger(page, "160");
  await expect(status(page, "Unsaved changes")).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toBeFocused();
  await expect(stagger(page)).toHaveValue("140");
  await button(page, "Redo").click();
  await expect(stagger(page)).toHaveValue("160");

  const field = stagger(page);
  await field.focus();
  await field.press("End");
  await field.pressSequentially("0");
  await field.press("Control+z");
  await expect(field).toHaveValue("160");
  await expect(status(page, "Unsaved changes")).toBeVisible();
  await field.press("Control+z");
  await expect(field).toHaveValue("140");
  await field.press("End");
  await field.pressSequentially("0");
  await field.press("Control+Shift+z");
  await expect(field).toHaveValue("1400");
  await expect(button(page, "Redo")).toBeEnabled();
  await field.press("Control+z");
  await field.press("Control+Shift+z");
  await expect(field).toHaveValue("160");
  await field.press("Meta+z");
  await expect(field).toHaveValue("140");
  await page.keyboard.press("Meta+Shift+z");
  await expect(field).toHaveValue("160");

  const leave = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await leave;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(status(page, "Unsaved changes")).toBeVisible();

  await field.focus();
  await field.press("End");
  await field.pressSequentially("0");
  await field.press("Meta+s");
  await expect(status(page, "Saved")).toBeVisible();
  await expect(field).toHaveValue("1600");
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  ).toBe(true);
  await page.reload();
  await expect(field).toHaveValue("160");
  await expect(button(page, "Undo")).toBeDisabled();
});

test("edits during a save remain unsaved and a second shortcut sends no request", async ({
  page,
}) => {
  await page.goto(shell);
  await setStagger(page, "170");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route("**/game-file", async (route) => {
    writes++;
    await held;
    await route.continue();
  });
  try {
    await button(page, "Save").click();
    await expect(status(page, "Unsaved changes")).toBeVisible();
    await expect(button(page, "Save")).toHaveAttribute("aria-busy", "true");
    await expect(button(page, "Save")).toBeFocused();
    await page.keyboard.press("Control+s");
    await setStagger(page, "180");
  } finally {
    release();
  }
  await expect(status(page, "Unsaved changes")).toBeVisible();
  await expect(button(page, "Save")).toBeEnabled();
  expect(writes).toBe(1);
  await button(page, "Undo").click();
  await expect(stagger(page)).toHaveValue("170");
  await expect(status(page, "Saved")).toBeVisible();
});

test("a refused save and a disk conflict keep edits until the file loads", async ({
  page,
  context,
}) => {
  await page.goto(shell);
  const savedStagger = await stagger(page).inputValue();
  await setStagger(page, "190");
  const refuse = "The document was refused.";
  await page.route(
    "**/game-file",
    (route) =>
      route.fulfill({
        json: { saved: false, why: "refused", message: refuse },
      }),
    { times: 1 },
  );
  await button(page, "Save").click();
  await expect(page.getByRole("alert")).toHaveText(refuse);
  await expect(stagger(page)).toHaveValue("190");

  const other = await context.newPage();
  await other.goto("/e2e/pages/storage.html");
  await expect(other.getByRole("status")).toHaveText("opened");
  await button(other, "Save").click();
  await expect(other.getByRole("status")).toHaveText("saved: Tried!");
  const before = await (await other.request.get("/game-file")).text();
  await other.close();

  await page.keyboard.press("Control+s");
  await expect(page.getByRole("alert")).toContainText(/changed/i);
  await expect(stagger(page)).toHaveValue("190");
  expect(await (await page.request.get("/game-file")).text()).toBe(before);

  await page.route(
    "**/game-file",
    (route) =>
      route.fulfill({
        json: {
          saved: false,
          why: "refused",
          message: "The file could not be read.",
        },
      }),
    { times: 1 },
  );
  const load = button(page, "Load again");
  await load.click();
  await expect(page.getByRole("alert")).toContainText(
    "The file could not be read.",
  );
  await expect(stagger(page)).toHaveValue("190");
  await expect(load).toBeFocused();
  await load.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tried!" })).toBeVisible();
  await expect(stagger(page)).toHaveValue(savedStagger);
  await expect(status(page, "Saved")).toBeVisible();
  await expect(button(page, "Save")).toBeFocused();
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeDisabled();
});
