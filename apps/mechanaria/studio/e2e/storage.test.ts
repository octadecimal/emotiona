import { expect, test } from "@playwright/test";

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
