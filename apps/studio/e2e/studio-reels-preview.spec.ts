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
