import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function openReels(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  return page.getByRole("group", { name: "Reel bank" });
}

async function checkWhileDragging(
  page: Page,
  handle: Locator,
  touch: boolean,
  check: () => Promise<void>,
) {
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  if (!box) throw new Error("The reel drag handle is hidden.");
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);

  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    try {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y + 30 }],
      });
      await check();
    } finally {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await cdp.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x, y + 30, { steps: 4 });
      await check();
    } finally {
      await page.mouse.up();
    }
  }
}

test("redraws the cyclic window during a drag, swaps once and undoes", async ({
  page,
  hasTouch,
}) => {
  const bank = await openReels(page);
  const center = page.getByRole("slider", { name: "Center stop" });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await page.getByRole("button", { name: "Previous center stop" }).click();
  await expect(center).toHaveValue("1");
  await checkWhileDragging(
    page,
    page.getByRole("button", { name: "Drag to scroll" }),
    hasTouch,
    async () => {
      await expect(center).toHaveValue("10");
      await expect(
        bank.getByRole("button", {
          name: "Reel 1, stop 1, Cherry, visible bottom, wrap",
        }),
      ).toBeVisible();
      await expect(
        bank.getByRole("button", {
          name: "Reel 5, stop 1, Star, visible bottom, wrap",
        }),
      ).toBeVisible();
      await expect(undo).toBeDisabled();
    },
  );

  await page.getByRole("button", { name: "Link reels" }).click();
  await page.getByRole("button", { name: "Next center stop" }).click();
  await expect(center).toHaveValue("1");
  await expect(
    bank.getByRole("button", {
      name: "Reel 5, stop 10, Cherry, visible middle",
    }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", {
      name: "Reel 1, stop 1, Cherry, visible middle, wrap",
    }),
  ).toBeVisible();
  await bank.getByRole("button", { name: /^Reel 1, stop 9, Seven/u }).click();
  await page.getByRole("button", { name: "Swap this stop" }).click();
  await bank.getByRole("button", { name: /^Reel 1, stop 10, Cherry/u }).click();
  await expect(
    bank.getByRole("button", {
      name: "Reel 1, stop 10, Seven, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await undo.click();
  await expect(
    bank.getByRole("button", {
      name: "Reel 1, stop 10, Cherry, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(center).toHaveValue("10");
  await expect(undo).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("protects locked stops and keeps copy and lock changes out of existing Studio", async ({
  page,
}) => {
  const bank = await openReels(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.startsWith("/api/games") &&
      request.method() !== "GET"
    )
      writes.push(request.method());
  });

  await bank.getByRole("button", { name: /^Reel 1, stop 3, Diamond/u }).click();
  await page.getByRole("button", { name: "Lock stop", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Swap this stop" }),
  ).toBeDisabled();
  await bank.getByRole("button", { name: /^Reel 2, stop 3, Cherry/u }).click();
  await page.getByRole("button", { name: "Copy this stop" }).click();
  await bank
    .getByRole("button", { name: /^Reel 1, stop 3, Diamond.*locked$/u })
    .click();
  await expect(page.getByRole("alert")).toContainText("Unlock");
  await page.getByRole("button", { name: "Cancel copy" }).click();
  await bank
    .getByRole("button", { name: /^Reel 1, stop 3, Diamond.*locked$/u })
    .click();
  await page.getByRole("button", { name: "Copy this stop" }).click();
  await bank.getByRole("button", { name: /^Reel 2, stop 3, Cherry/u }).click();
  await expect(
    bank.getByRole("button", { name: /^Reel 2, stop 3, Diamond/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  const discard = page.getByRole("alertdialog");
  await discard.getByRole("button", { name: "Cancel" }).click();
  await expect(
    bank.getByRole("button", { name: /^Reel 2, stop 3, Diamond/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Return to existing Studio" }).click();
  await discard.getByRole("button", { name: "Discard and return" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("resizes mixed reels, wraps them by the same delta and protects each reel's constraints", async ({
  page,
}) => {
  const bank = await openReels(page);
  await page.getByText("Configure lengths").click();
  await page.getByLabel("Resize scope").selectOption("all");
  const lengths = [6, 72, 100, 48, 120];
  for (const [reel, length] of lengths.entries()) {
    await page
      .getByLabel(`Reel ${reel + 1} length`, { exact: true })
      .fill(String(length));
  }
  const apply = page.getByRole("button", { name: "Apply lengths" });
  await apply.click();
  for (const [reel, length] of lengths.entries()) {
    await expect(
      bank.getByRole("button", {
        name: `Reel ${reel + 1}, ${length} stops`,
        exact: true,
      }),
    ).toBeVisible();
  }

  const previous = page.getByRole("button", { name: "Previous center stop" });
  await previous.click();
  await previous.click();
  for (const [reel, length] of lengths.entries()) {
    await expect(
      bank.getByRole("button", {
        name: new RegExp(
          `^Reel ${reel + 1}, stop ${length}, .*visible middle`,
          "u",
        ),
      }),
    ).toBeVisible();
  }

  await bank
    .getByRole("button", { name: "Reel 1, stop 6, Star, visible middle" })
    .click();
  await page.getByRole("button", { name: "Lock stop", exact: true }).click();
  await page.getByLabel("Reel 1 length", { exact: true }).fill("5");
  await page.getByLabel("Reel 2 length", { exact: true }).fill("71");
  await apply.click();
  await expect(page.getByRole("alert")).toContainText("Unlock reel 1, stop 6");
  await expect(
    bank.getByRole("button", { name: "Reel 2, 72 stops", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Unlock stop", exact: true }).click();

  await page.getByRole("button", { name: "Link reels" }).click();
  const center = page.getByRole("slider", { name: "Center stop" });
  await center.focus();
  await center.press("Home");
  await expect(
    bank.getByRole("button", { name: /Reel 5, stop 120, .*visible middle/u }),
  ).toBeVisible();
  await bank
    .getByRole("button", { name: /^Reel 1, stop 3, Diamond, offset 2/u })
    .click();
  await expect(
    page.getByText("Diamond share on reel 1 · 1/6 (16.67%)"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Lock count", exact: true }).click();

  await page.getByLabel("Resize scope").selectOption("one");
  const first = page.getByLabel("Reel 1 length", { exact: true });
  await first.fill("2");
  await apply.click();
  await expect(page.getByRole("alert")).toContainText(
    "Unlock the Diamond count on reel 1",
  );
  await page.getByRole("button", { name: "Unlock count", exact: true }).click();
  await page.getByLabel("Minimum length", { exact: true }).fill("2");
  await page.getByLabel("Maximum length", { exact: true }).fill("6");
  await page.getByLabel("Fix length at 6 stops").check();
  const constraints = page.getByRole("button", { name: "Apply constraints" });
  await constraints.click();
  await first.fill("2");
  await apply.click();
  await expect(page.getByRole("alert")).toContainText("fixed at 6 stops");
  await page.getByLabel("Fix length at 6 stops").uncheck();
  await constraints.click();
  await first.fill("2");
  await apply.click();
  await expect(
    bank.getByRole("button", { name: /Reel 1, stop 2, Bell, visible top/u }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", {
      name: /Reel 1, stop 1, Cherry, visible middle/u,
    }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", { name: /Reel 1, stop 2, Bell, visible bottom/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    bank.getByRole("button", { name: "Reel 1, 6 stops", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(
    bank.getByRole("button", { name: "Reel 1, 2 stops", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
