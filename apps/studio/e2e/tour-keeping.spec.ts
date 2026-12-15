import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import { readFile } from "node:fs/promises";

const preview = "/tour-keeping.html";

function trackSideEffects(page: Page) {
  const api: string[] = [];
  const downloads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) api.push(`${request.method()} ${path}`);
  });
  page.on("download", (download) =>
    downloads.push(download.suggestedFilename()),
  );
  return { api, downloads };
}

function isReplay(request: Request) {
  return new URL(request.url()).pathname === "/api/v1/replay";
}

test("opens the replay file lesson as a temporary example", async ({
  page,
}) => {
  await page.goto(preview);
  await expect(
    page.getByRole("heading", { name: "Export and reopen a run" }),
  ).toBeVisible();
  await expect(page.getByText("Midnight Valley 1 of 3")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download pool" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download diagnostic" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open replay" }),
  ).toBeInViewport({ ratio: 1 });
});

test("the guide demonstrates the restored draft and reader copy with keyboard navigation alone", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await page.goto(preview);
  const initialAddress = page.url();
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  async function press(name: string) {
    await expect(button(name)).toBeEnabled();
    await button(name).press("Enter");
  }
  await expect(heading("Export and reopen a run")).toBeFocused();
  const before = await page.evaluate(() => ({
    history: history.length,
    session: { ...sessionStorage },
    local: { ...localStorage },
  }));
  await page.keyboard.press("Tab");
  await expect(button("Return")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("Next")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(heading("Pick up where you left off")).toBeFocused();
  await expect(page.getByText("Midnight Valley 2 of 3")).toBeVisible();
  await expect(heading("Signed-out example")).toBeVisible();
  await expect(heading("Signed-in owner example")).toBeVisible();
  await expect(heading("Targets draft restored")).toHaveCount(0);
  await press("Restore draft");
  await expect(heading("Pick up where you left off")).toBeFocused();
  await expect(heading("Targets draft restored")).toBeVisible();
  await expect(page.getByText(/Candidate budget 125,000/)).toBeVisible();
  const run = page.getByRole("combobox", { name: "Run" });
  await expect(run.getByRole("option")).toHaveText([
    "Select a run",
    "Run 1 · Diagnostic",
    "Run 2 · Pool",
  ]);
  await press("Back");
  await expect(heading("Targets draft restored")).toHaveCount(0);
  await expect(heading("Pick up where you left off")).toBeFocused();
  await press("Restore draft");
  await press("Next");

  await expect(heading("Share a result")).toBeFocused();
  await expect(page.getByText("Midnight Valley 3 of 3")).toBeVisible();
  await expect(button("Game Settings")).toBeVisible();
  await press("See audience");
  await expect(heading("Share a result")).toBeFocused();
  await expect(page.getByText(/public.*confirmed audience/i)).toBeVisible();
  await press("See reader view");
  await expect(heading("Share a result")).toBeFocused();
  await expect(heading("Signed-in public reader example")).toBeVisible();
  await expect(heading("Private copy example")).toBeVisible();
  await expect(page.getByText(/1 run · owned by example-reader/)).toBeVisible();
  await expect(heading("Targets draft restored")).toHaveCount(0);

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    width: document.documentElement.scrollWidth,
    controls: Array.from(
      document.querySelectorAll("nav[aria-label='Tour navigation'] button"),
      (item) => item.getBoundingClientRect().height,
    ),
  }));
  expect(dimensions.width).toBe(dimensions.viewport);
  expect(dimensions.controls.every((height) => height >= 44)).toBe(true);
  await press("Finish");
  await expect(button("Restart example")).toBeFocused();
  await expect(heading("Private copy example")).toHaveCount(0);
  await press("Restart example");
  await expect(heading("Export and reopen a run")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(heading("Sample cleared")).toBeVisible();
  await expect(button("Restart example")).toBeFocused();
  await expect(page).toHaveURL(initialAddress);
  expect(
    await page.evaluate(() => ({
      history: history.length,
      session: { ...sessionStorage },
      local: { ...localStorage },
    })),
  ).toEqual(before);
  expect(effects).toEqual({ api: [], downloads: [] });
});

test("only downloads on request and reopens both files through the current replay verifier", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  await page.goto(preview);
  const initialAddress = page.url();
  await page.getByRole("button", { name: "Open replay" }).click();
  const examples = [
    {
      kind: "pool",
      count: 100_000,
      evidence: "Pool filled at draw 101,960",
      fingerprint:
        "cc5545760ae7bcd8e21455c2998ed6a30456defd4b067ee8dd23262746223a70",
    },
    {
      kind: "diagnostic",
      count: 94_558,
      evidence: "5,442 results missing",
      fingerprint:
        "2eb96854d56db14e53a9cec2ca48b40b26f062ff8faadd42ed2af0e388d37289",
    },
  ];
  expect(effects).toEqual({ api: [], downloads: [] });
  for (const { kind, count, evidence, fingerprint } of examples) {
    const requestedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: `Download ${kind}` }).click();
    const download = await requestedDownload;
    expect(download.suggestedFilename()).toBe(`midnight-valley-${kind}.json`);
    const file = await readFile(await download.path(), "utf8");
    const bundle: unknown = JSON.parse(file);
    expect(bundle).toMatchObject({
      kind,
      fingerprint,
      title: "Midnight Valley",
    });
    const replay = page.waitForRequest(isReplay);
    await page.getByRole("button", { name: `Verify ${kind} example` }).click();
    expect((await replay).postData()).toBe(file);
    await expect(
      page.getByRole("heading", { name: `Verified ${kind} replay` }),
    ).toBeVisible();
    const result = page.getByRole("status");
    await expect(result).toContainText(
      `${count.toLocaleString("en-US")} of 100,000 kept`,
    );
    await expect(result).toContainText(evidence);
    await expect(result).toContainText("Seed 48,291 · 110,000 draws");
    await expect(page).toHaveURL(initialAddress);
  }
  expect(effects).toEqual({
    api: [
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/replay",
      "POST /api/v1/runs",
      "POST /api/v1/export",
      "POST /api/v1/replay",
    ],
    downloads: ["midnight-valley-pool.json", "midnight-valley-diagnostic.json"],
  });
});

test("aborts an unfinished verification on exit and restarts with no replay or download", async ({
  page,
}) => {
  const effects = trackSideEffects(page);
  let unblock: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/v1/replay", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto(preview);
    await page.getByRole("button", { name: "Open replay" }).click();
    const request = page.waitForRequest(isReplay);
    await page.getByRole("button", { name: "Verify pool example" }).click();
    await request;
    await expect(page.getByRole("status")).toHaveText("Verifying replay…");
    const aborted = page.waitForEvent("requestfailed", { predicate: isReplay });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Pick up where you left off" }),
    ).toBeFocused();
    unblock?.();
    expect((await aborted).failure()?.errorText).toMatch(/abort/i);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Export and reopen a run" }),
    ).toBeFocused();
    await expect(
      page.getByRole("button", { name: "Open replay" }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("status")).toHaveCount(0);
    await page.getByRole("button", { name: "Return" }).click();
    await expect(
      page.getByRole("heading", { name: "Sample cleared" }),
    ).toBeVisible();
    expect(effects).toEqual({
      api: ["POST /api/v1/runs", "POST /api/v1/export", "POST /api/v1/replay"],
      downloads: [],
    });
  } finally {
    unblock?.();
  }
});

test.describe("signed-out preview", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("offers sign-in after an explicit file action and keeps account examples local", async ({
    page,
  }) => {
    const effects = trackSideEffects(page);
    await page.goto(preview);
    const initialAddress = page.url();
    await page.getByRole("button", { name: "Download pool" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Sign in to use the sample files",
    );
    await expect(
      page.getByRole("link", { name: "Sign in in a new tab" }),
    ).toHaveAttribute("href", "/sign-in");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Open game", exact: true }).click();
    await page
      .getByRole("button", { name: "Midnight Valley · Private" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Targets draft restored" }),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Run" })
      .selectOption({ label: "Run 1 · Diagnostic" });
    await expect(page.getByText(/94,558 of 100,000 kept/)).toBeVisible();
    await page.getByRole("button", { name: "Restore draft" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Game Settings" }).click();
    await expect(page.getByText(/public.*confirmed audience/i)).toBeVisible();
    await page.getByRole("button", { name: "Copy run" }).click();
    await expect(
      page.getByRole("heading", { name: "Private copy example" }),
    ).toBeVisible();
    await expect(page).toHaveURL(initialAddress);
    expect(effects).toEqual({ api: ["POST /api/v1/runs"], downloads: [] });
  });
});
