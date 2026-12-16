import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { expectStaticLandscape } from "./landscape-assertions";

async function openExample(page: Page) {
  await page.goto("/studio/0");
  const plan = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/plan" &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: /Explore Solar Ridge/ })
    .press("Enter");
  expect((await plan).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Solar Ridge" }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Generate", exact: true }),
  ).toBeEnabled();
}

async function seek(page: Page, position: number) {
  const draw = page.getByRole("textbox", { name: "Go to draw" });
  await draw.fill(String(position));
  await draw.press("Enter");
  await expect(
    page.getByRole("slider", { name: "Candidate draw" }),
  ).toHaveValue(String(position));
}

async function revealInRail(rail: Locator, control: Locator) {
  await expect
    .poll(async () => {
      const [bounds, item] = await Promise.all([
        rail.boundingBox(),
        control.boundingBox(),
      ]);
      return Boolean(
        bounds &&
        item &&
        item.x >= bounds.x - 1 &&
        item.x + item.width <= bounds.x + bounds.width + 1,
      );
    })
    .toBe(true);
}

async function belowDock(dock: Locator, destination: Locator) {
  await expect(destination).toBeFocused();
  await expect
    .poll(async () => {
      const [row, target] = await Promise.all([
        dock.boundingBox(),
        destination.boundingBox(),
      ]);
      return Boolean(row && target && target.y >= row.y + row.height + 7);
    })
    .toBe(true);
}

async function expectDocumentPadding(header: Locator) {
  await expect
    .poll(() =>
      header.evaluate((element) => {
        const offset = Number.parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop,
        );
        return Math.abs(offset - element.getBoundingClientRect().height - 8);
      }),
    )
    .toBeLessThan(0.5);
}

test("keeps the run picker and a keyboard-accessible rail above long results", async ({
  page,
}, info) => {
  const phone = info.project.name === "narrow-phone";
  await page.setViewportSize(
    phone ? { width: 320, height: 568 } : { width: 1440, height: 970 },
  );
  await openExample(page);

  const header = page.locator(".workspace-header");
  const dock = header.locator(".studio-run-nav-host > .workspace-run-dock");
  const views = dock.getByRole("navigation", { name: "Run views" });
  const picker = dock.getByRole("combobox", { name: "Run", exact: true });
  const current = views.locator('[aria-current="page"]');
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await expect(current).toHaveText("Targets");
  await expect(picker).toHaveCount(0);
  await generate.press("Enter");
  await expect(current).toHaveText("Playback");
  const first = await picker.inputValue();
  const edit = page.getByRole("button", { name: "Edit targets", exact: true });
  await edit.press("Enter");
  await expect(current).toHaveText("Targets");
  await expect(picker).toBeVisible();
  await belowDock(
    header,
    page.getByRole("heading", { name: "Targets", exact: true }),
  );
  await page
    .getByRole("spinbutton", { name: "Candidate budget" })
    .fill("90000");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  const ineligible = "Example · Run 2 · 90,000 draws";
  await expect(
    picker.getByRole("option", { name: ineligible, exact: true }),
  ).toBeAttached();
  await expect(header).toHaveAttribute("data-docked", String(phone));
  await expect(page.locator(".workspace-run-dock")).toHaveCount(1);
  await picker.selectOption(first);
  const pickerSummary = dock.locator(".workspace-run-selection");
  await expect(pickerSummary).toBeVisible();
  await expect(pickerSummary).toContainText("Run 1");
  await views.getByRole("button", { name: "Buckets" }).press("Enter");
  const bucketsHeading = page.getByRole("heading", {
    name: "Buckets",
    exact: true,
  });
  await belowDock(header, bucketsHeading);
  await expectDocumentPadding(header);
  if (phone) {
    await expect(header).toHaveAttribute("data-condensed", "true");
    const withoutInset = await header.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    for (const inset of [11, 0]) {
      await header.evaluate((element, inset) => {
        if (inset) element.style.paddingTop = `${inset}px`;
        else element.style.removeProperty("padding-top");
      }, inset);
      expect(
        await header.evaluate(
          (element) => element.getBoundingClientRect().height,
        ),
      ).toBeCloseTo(withoutInset + inset);
      await expectDocumentPadding(header);
      await belowDock(header, bucketsHeading);
      await expect
        .poll(async () => {
          const [row, heading] = await Promise.all([
            header.boundingBox(),
            bucketsHeading.boundingBox(),
          ]);
          return row && heading
            ? Math.abs(heading.y - row.y - row.height - 8)
            : Infinity;
        })
        .toBeLessThan(1);
    }
  }
  const scroll = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    return window.scrollY;
  });
  expect(scroll).toBeGreaterThan(400);
  await expect(dock).toBeInViewport({ ratio: 1 });
  await expect(picker).toBeInViewport({ ratio: 1 });
  const pickerStart = await picker.boundingBox();
  await picker.focus();
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  const destinations = ["Overview", "Playback", "Buckets", "Compare", "Checks"];
  for (const name of destinations) {
    await page.keyboard.press("Tab");
    const button = views.getByRole("button", { name, exact: true });
    await expect(button).toBeFocused();
    await revealInRail(views, button);
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  }
  expect((await picker.boundingBox())?.x).toBe(pickerStart?.x);

  await page.keyboard.press("Enter");
  await belowDock(
    header,
    page.getByRole("heading", { name: "Targets met", exact: true }),
  );
  await expect(current).toHaveText("Checks");
  if (phone) {
    await views.evaluate((rail) => {
      rail.scrollLeft = 0;
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(await views.evaluate((rail) => rail.scrollLeft)).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await revealInRail(views, current);
  }

  await picker.selectOption({ label: ineligible });
  await views.getByRole("button", { name: "Playback" }).press("Enter");
  await expect(current).toHaveText("Playback");
  await expect(
    page.getByRole("button", { name: "Start experiment" }),
  ).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Run views" })).toHaveCount(
    1,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => innerWidth),
  );
});

test("plays the fitted Rust run and preserves the trace through reverse seeks and Skip", async ({
  page,
}) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await openExample(page);
  await expect(page.getByText("20%", { exact: true })).toBeVisible();
  await expect(page.getByText("196,667", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /0× 0× 70,000 0/ })).toBeVisible();
  await expect(
    page.getByRole("row", { name: /100×\+ 150× 59 8\.85/ }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Generate", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selection playback" }),
  ).toBeFocused();
  const reduced = await page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  if (!reduced)
    await page.getByRole("button", { name: "Pause" }).press("Enter");
  const slider = page.getByRole("slider", { name: "Candidate draw" });
  const status = page.getByRole("status");
  await expect(slider).toHaveValue("0");
  await expect(status).toContainText(/curves overlap/);
  const nextEvent = page.getByRole("button", { name: "Next event" });
  await nextEvent.press("Enter");
  await expect(slider).toHaveValue("90095");
  await expect(status).toContainText("0× is the first quota to fill");
  await expect(page.locator(".playback-fill-streak")).toHaveCount(
    reduced ? 0 : 1,
  );
  await nextEvent.press("Enter");
  await expect(slider).toHaveValue("90096");
  await expect(status).toContainText(
    /discarding low payouts has lifted retained RTP/i,
  );
  await expect(
    page.getByRole("button", { name: "Draw 90,096 RTP traces diverge" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Skip to end" }).press("Enter");
  await expect(slider).toHaveValue("500000");
  await expect(status).toContainText("Pool filled at draw 208,421");
  const picker = page.getByRole("combobox", { name: "Run" });
  const runId = await picker.inputValue();
  await expect(picker.getByRole("option")).toHaveText(/Example.*Run 1/);

  await seek(page, 132000);
  await expect(page.getByText("98,377", { exact: true })).toBeVisible();
  await expect(page.getByText("Raw 73.87%")).toBeVisible();
  await expect(page.getByText("Kept 92.45%")).toBeVisible();
  await expect(picker).toHaveValue(runId);
  await page
    .getByRole("button", { name: "Draw 90,095 0× fills first" })
    .press("Enter");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveValue("90094");
  await expect(status).toContainText(/the RTP curves overlap/i);

  await seek(page, 0);
  await page
    .getByRole("combobox", { name: "Playback speed" })
    .selectOption("2");
  await page.getByRole("button", { name: "Resume" }).press("Enter");
  await page.clock.runFor(200);
  await page.getByRole("button", { name: "Pause" }).press("Enter");
  const leadingDraws = Number(await slider.inputValue());
  expect(leadingDraws).toBeGreaterThan(0);
  await seek(page, 208421);
  await page.getByRole("button", { name: "Resume" }).press("Enter");
  await page.clock.runFor(200);
  await page.getByRole("button", { name: "Pause" }).press("Enter");
  const trailingDraws = Number(await slider.inputValue()) - 208421;
  expect(trailingDraws).toBeGreaterThan(4 * leadingDraws);
  await expect(status).toContainText("Remaining draws are discarded");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
});

test("edits explicit quotas, explains impossible plans, and recovers a live shortage", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openExample(page);
  const rtp = page.getByRole("spinbutton", { name: "RTP (%)" });
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await rtp.fill("0");
  await expect(page.getByRole("alert")).toContainText(
    "Revise the RTP and hit targets or pool size",
  );
  await expect(generate).toBeDisabled();
  await rtp.fill("96");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  const picker = page.getByRole("combobox", { name: "Run" });
  await expect(picker).toBeVisible();
  const firstId = await picker.inputValue();
  const frame = page.locator(".workspace-frame");
  const art = await expectStaticLandscape(frame);
  const initialArt = await art.innerHTML();
  const editTargets = frame.getByRole("button", { name: "Edit targets" });
  await frame.scrollIntoViewIfNeeded();
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(editTargets).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  await picker.focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Overview", exact: true }),
  ).toBeFocused();
  await editTargets.press("Enter");
  await expect(page.getByRole("heading", { name: "Targets" })).toBeFocused();
  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  await budget.fill("90000");
  await expect(
    page.getByText(/each draw can add at most one retained seed/i),
  ).toBeVisible();
  await budget.fill("110000");
  await expect(generate).toBeEnabled();
  const explicit = page.getByRole("radio", { name: "Explicit" });
  await explicit.check();
  const firstQuota = page.getByRole("spinbutton", {
    name: "0× quota",
    exact: true,
  });
  const secondQuota = page.getByRole("spinbutton", {
    name: "<1× quota",
    exact: true,
  });
  await firstQuota.fill("69999");
  await expect(page.getByRole("alert")).toContainText(/total.*pool size/i);
  await expect(generate).toBeDisabled();
  await secondQuota.fill("13870");
  await expect(generate).toBeEnabled();
  await firstQuota.fill("70000");
  await secondQuota.fill("13869");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");

  const slider = page.getByRole("slider", { name: "Candidate draw" });
  await expect(slider).toHaveValue("0");
  await expect(page.getByText(/Seed 48,291 · Explicit quotas/)).toBeVisible();
  expect(await picker.inputValue()).not.toBe(firstId);
  expect(await art.innerHTML()).toBe(initialArt);
  await page.getByRole("button", { name: "Skip to end" }).press("Enter");
  await expect(slider).toHaveValue("110000");
  await expect(page.getByRole("status")).toContainText("5,442 seeds missing");
  const deficits = page.getByRole("list", { name: "Bucket deficits" });
  await expect(deficits.getByRole("listitem")).toHaveCount(7);
  await expect(deficits.getByText("100×+ needs 24 more")).toBeVisible();

  await page
    .getByRole("button", { name: "Review shortfall and edit targets" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "5,442 seeds missing from this run" }),
  ).toBeFocused();
  await expect(deficits.getByRole("listitem")).toHaveCount(7);
  await expect(budget).toHaveValue("110000");
  await expect(explicit).toBeChecked();
  await expect(firstQuota).toHaveValue("70000");
  await picker.selectOption(firstId);
  await expect(slider).toHaveValue("0");
  await expect(slider).toHaveAttribute("max", "500000");
  await expect(page.getByText(/Seed 48,291 · Fitted quotas/)).toBeVisible();
  await expectStaticLandscape(frame);
  expect(await art.innerHTML()).toBe(initialArt);
});

test("explains a live run, tightens the budget and preserves both short runs through recovery", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openExample(page);
  const generate = page.getByRole("button", { name: "Generate", exact: true });
  await generate.press("Enter");
  const playbackHeading = page.getByRole("heading", {
    name: "Selection playback",
  });
  await expect(playbackHeading).toBeFocused();
  const picker = page.getByRole("combobox", { name: "Run" });
  const initialId = await picker.inputValue();
  const views = page.getByRole("navigation", { name: "Run views" });
  const overview = views.getByRole("button", { name: "Overview" });
  const playback = views.getByRole("button", { name: "Playback" });
  await expect(playback).toHaveAttribute("aria-current", "page");
  await overview.press("Enter");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeFocused();
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Solar Ridge" })).toHaveCount(
    1,
  );
  await expect(page.getByRole("main")).not.toContainText(initialId);

  const verification = page.getByRole("region", { name: "Verification" });
  await expect(verification).toContainText("Targets met");
  await expect(
    verification.getByText("196,667", { exact: true }),
  ).toBeVisible();
  await expect(
    verification.getByText("208,421", { exact: true }),
  ).toBeVisible();
  const distribution = page.getByRole("region", {
    name: "Payout distribution",
  });
  await distribution
    .getByRole("button", { name: /^100×\+ distribution/ })
    .press("Enter");
  const bucket = page.getByRole("group", { name: "Selected bucket" });
  const buckets = views.getByRole("button", { name: "Buckets" });
  await expect(buckets).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Buckets" })).toBeFocused();
  await expect(bucket.getByText("100×+ bucket")).toBeVisible();
  await expect(picker).toHaveValue(initialId);
  for (const value of ["140 (0.028%)", "59 (0.059%)", "42.143%", "8.85 pp"])
    await expect(bucket.getByText(value, { exact: true })).toBeVisible();
  await overview.press("Enter");
  await distribution
    .locator("summary")
    .filter({ hasText: "Bucket data" })
    .press("Enter");
  await distribution
    .getByRole("button", { name: "Select 50–100× bucket" })
    .press("Enter");
  await expect(buckets).toHaveAttribute("aria-current", "page");
  await expect(bucket.getByText("50–100× bucket")).toBeVisible();
  await expect(picker).toHaveValue(initialId);
  await overview.press("Enter");
  const convergence = page.getByRole("region", { name: "RTP convergence" });
  await expect(convergence).toContainText("Candidate draw order");
  await expect(convergence).toContainText("Shuffled retained sampling order");
  await convergence
    .locator("summary")
    .filter({ hasText: "Convergence data" })
    .press("Enter");
  await expect(
    convergence.getByRole("row", { name: "8,334 72.66% 104.37%" }),
  ).toBeVisible();

  const budget = page.getByRole("spinbutton", { name: "Candidate budget" });
  const pool = page.getByRole("spinbutton", { name: "Retained pool size" });
  await page.getByRole("button", { name: "Tighten budget" }).press("Enter");
  await expect(budget).toBeFocused();
  await expect(budget).toHaveValue("110000");
  await expect(pool).toHaveValue("100000");
  await expect(picker).toHaveValue("");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await expect(playbackHeading).toBeFocused();
  const tightId = await picker.inputValue();
  expect(tightId).not.toBe(initialId);
  await overview.press("Enter");
  const tight = page.getByRole("region", {
    name: "5,442 seeds short across 7 buckets",
  });
  await expect(tight.getByRole("listitem")).toHaveCount(7);
  await expect(tight.getByText("100×+: 24")).toBeVisible();
  await expect(verification.getByText("Never filled")).toBeVisible();

  const startExperiment = page.getByRole("button", {
    name: "Start experiment",
  });
  await expect(startExperiment).toHaveCount(1);
  await tight.getByRole("button", { name: "Start experiment" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Test changed odds" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Back to source run" }).press("Enter");
  await expect(overview).toBeFocused();
  await expect(picker).toHaveValue(tightId);

  await tight.getByRole("button", { name: "Increase budget" }).press("Enter");
  await expect(budget).toBeFocused();
  await expect(budget).toHaveValue("110000");
  const deficits = page.getByRole("list", { name: "Bucket deficits" });
  await expect(deficits.getByRole("listitem")).toHaveCount(7);
  await budget.fill("90000");
  await expect(generate).toBeEnabled();
  await generate.press("Enter");
  await expect(playbackHeading).toBeFocused();
  const belowPoolId = await picker.inputValue();
  expect(belowPoolId).not.toBe(tightId);
  await overview.press("Enter");
  const belowPool = page.getByRole("region", {
    name: "10,000 seeds short across 9 buckets",
  });
  await expect(belowPool).toContainText("Each draw supplies at most one seed.");
  await expect(
    page.getByRole("button", { name: /Start experiment|Optimize/i }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  await belowPool
    .getByRole("button", { name: "Increase budget" })
    .press("Enter");
  await expect(budget).toBeFocused();
  await expect(budget).toHaveValue("90000");
  await expect(deficits.getByRole("listitem")).toHaveCount(9);
  await picker.selectOption(belowPoolId);
  await belowPool
    .getByRole("button", { name: "Reduce pool size" })
    .press("Enter");
  await expect(pool).toBeFocused();
  await expect(pool).toHaveValue("100000");
  await expect(budget).toHaveValue("90000");
  await expect(deficits.getByRole("listitem")).toHaveCount(9);
  await picker.selectOption(tightId);
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(tight).toBeVisible();
  await picker.selectOption(initialId);
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(verification).toContainText("208,421");
  await picker.selectOption(belowPoolId);
  await expect(belowPool).toBeVisible();
  await expect(picker.getByRole("option")).toHaveCount(3);
});
