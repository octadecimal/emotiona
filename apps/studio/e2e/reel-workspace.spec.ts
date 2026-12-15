import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const workspacePath = "/src/reels/workspace/index.html";
const originalFingerprint =
  "ae94cd2eba3b86d903f222e367c2fabcea2c48660e6ae571ae44976b1f739cc5";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const model = (page: Page) =>
  page.getByRole("combobox", { name: "Model", exact: true });
const history = (page: Page) =>
  page.getByRole("combobox", { name: "Run history" });
const pool = (page: Page) =>
  page.getByRole("region", { name: "Current retained order" });
const original = (page: Page) =>
  page.getByRole("region", { name: "Original retained order" });

async function open(page: Page) {
  await page.goto(workspacePath);
  await expect(
    page.getByRole("heading", { name: "Reel workspace" }),
  ).toBeVisible();
  await expect(button(page, "Generate")).toBeEnabled();
}

function responseFor(page: Page, name: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v3/" + name &&
      response.request().method() === "POST",
  );
}

async function generate(page: Page) {
  await button(page, "Generate").click();
  await expect(page.getByText("Run generated.", { exact: true })).toBeVisible();
  return history(page).inputValue();
}

async function apply(page: Page) {
  await button(page, "Apply draft").click();
  await expect(page.getByText(/Targets applied/u)).toBeVisible();
}

test("keeps invalid raw input and recovers a short run at the same budget", async ({
  page,
}) => {
  await open(page);
  await button(page, "Targets").click();
  await expect(
    page.getByRole("region", { name: "Current draft forecast" }),
  ).toContainText("168.75%");
  const seed = page.getByRole("textbox", { name: "Start seed" });
  const budget = page.getByRole("textbox", { name: "Draw budget" });
  await seed.fill("");
  await expect(button(page, "Apply draft")).toBeDisabled();
  await model(page).selectOption("1");
  await expect(history(page).locator("option:checked")).toHaveText(
    "Fixed starter",
  );
  await model(page).selectOption("3");
  await expect(page.getByText(/Seed 17 · 8 draws/u)).toBeVisible();
  await button(page, "Targets").click();
  await expect(seed).toHaveValue("");
  await seed.fill("0");
  await expect(budget).toHaveValue("8");
  await apply(page);
  const short = await generate(page);
  await expect(
    page.getByRole("heading", { name: "Pool shortfall" }),
  ).toBeVisible();
  await expect(
    page.getByText("1 of 4 places unfilled after 8 draws."),
  ).toBeVisible();
  await button(page, "Review fixed-budget recovery").click();
  await expect(seed).toHaveValue("0");
  await expect(budget).toHaveValue("8");
  await seed.fill("17");
  await apply(page);
  const recovered = await generate(page);
  await expect(page.getByText("Start seed 17", { exact: false })).toBeVisible();
  await button(page, "Checks").click();
  await expect(page.getByText("5 of 5 checks passed.")).toBeVisible();
  await button(page, "Targets").click();
  await budget.fill("0");
  await apply(page);
  await generate(page);
  await expect(
    page.getByRole("heading", { name: "Zero draw budget" }),
  ).toBeVisible();
  await button(page, "Playback").click();
  await expect(page.getByText("No draws at zero budget.")).toBeVisible();
  await history(page).selectOption(short);
  await expect(
    page.getByRole("heading", { name: "Pool shortfall" }),
  ).toBeVisible();
  await history(page).selectOption(recovered);
  await expect(page.getByText("Draw 4", { exact: true })).toBeVisible();
});

test("verifies stop detail, ordered swap, export, replay and undo while Playback stays original", async ({
  page,
}) => {
  await open(page);
  await generate(page);
  await button(page, "Buckets").click();
  await expect(pool(page).getByRole("button")).toHaveText([
    "Seed 17",
    "Seed 19",
    "Seed 18",
    "Seed 20",
  ]);
  let reply = responseFor(page, "detail");
  await pool(page).getByRole("button", { name: "Seed 18" }).click();
  expect((await reply).request().postDataJSON() as unknown).toMatchObject({
    seed: 18,
    runFingerprint: originalFingerprint,
  });
  const detail = page.getByRole("region", { name: "Seed detail" });
  await expect(
    detail.getByRole("region", { name: "Submitted reel 2" }),
  ).toContainText("Window 5 → 0 → 1");
  await expect(
    detail
      .getByRole("region", { name: "Submitted reel 2" })
      .locator("[aria-current=true]"),
  ).toHaveText("5 B");
  await expect(
    detail
      .getByRole("table", { name: "Wrapped grid" })
      .locator("td[data-winning]"),
  ).toHaveCount(4);
  await expect(detail).toContainText(
    "Path 1 from the right · 4 A · Tier 4 · Award 600/100",
  );
  await expect(detail.getByLabel("Equal-return replacement seed")).toHaveValue(
    "21",
  );
  reply = responseFor(page, "swaps");
  await button(page, "Swap seed").click();
  expect((await reply).request().postDataJSON() as unknown).toMatchObject({
    runFingerprint: originalFingerprint,
    swaps: [{ retainedSeed: 18, replacementSeed: 21 }],
  });
  await expect(pool(page).getByRole("button")).toHaveText([
    "Seed 17",
    "Seed 19",
    "Seed 21",
    "Seed 20",
  ]);

  await button(page, "Playback").click();
  const cursor = page.getByRole("slider", { name: "Candidate draw" });
  await expect(cursor).toHaveValue("8");
  await cursor.press("Home");
  await expect(cursor).toHaveValue("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );
  await expect(original(page).getByRole("button")).toHaveText([
    "Seed 17",
    "Seed 19",
    "Seed 18",
    "Seed 20",
  ]);
  await expect(
    page.getByRole("row", { name: "5 Seed 21 2/1 Discarded" }),
  ).toBeVisible();

  const download = page.waitForEvent("download");
  reply = responseFor(page, "export");
  await button(page, "Export").click();
  expect((await reply).request().postDataJSON() as unknown).toMatchObject({
    runFingerprint: originalFingerprint,
    swaps: [{ retainedSeed: 18, replacementSeed: 21 }],
  });
  const path = await (await download).path();
  expect(path).toBeTruthy();
  const file = page.getByLabel("Import reel bundle");
  const raw = await readFile(path);
  const bundle = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  expect(bundle).toMatchObject({
    bundleVersion: 3,
    kind: "pool",
    swaps: [{ retainedSeed: 18, replacementSeed: 21 }],
  });
  expect(bundle.fingerprint).not.toBe(originalFingerprint);
  const old = await history(page).inputValue();
  await file.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ ...bundle, fingerprint: "0".repeat(64) }),
    ),
  });
  await expect(page.getByRole("alert")).toContainText(
    "stored evidence matches regeneration",
  );
  await expect(history(page)).toHaveValue(old);

  reply = responseFor(page, "replay");
  await file.setInputFiles({
    name: "reel-run.json",
    mimeType: "application/json",
    buffer: raw,
  });
  expect((await reply).request().postData()).toBe(raw.toString("utf8"));
  await expect(page.getByText("Replay verified.")).toBeVisible();
  await button(page, "Buckets").click();
  await expect(pool(page).getByRole("button")).toHaveText([
    "Seed 17",
    "Seed 19",
    "Seed 21",
    "Seed 20",
  ]);
  reply = responseFor(page, "swaps");
  await button(page, "Undo swap").click();
  expect((await reply).request().postDataJSON() as unknown).toMatchObject({
    runFingerprint: originalFingerprint,
    swaps: [],
  });
  await expect(pool(page).getByRole("button")).toHaveText([
    "Seed 17",
    "Seed 19",
    "Seed 18",
    "Seed 20",
  ]);
});

test("aligns exact mixed returns and clears pending results when changing models", async ({
  page,
}) => {
  await open(page);
  const reel = await generate(page);
  await button(page, "Compare").click();
  const baseline = page.getByRole("combobox", { name: "Baseline run" });
  await expect(baseline).toHaveValue("");
  let compared = responseFor(page, "compare");
  await baseline.selectOption("fixed-sample");
  let reply = await compared;
  expect(reply.status()).toBe(200);
  const first = reply.request().postDataJSON() as {
    active: unknown;
    baseline: unknown;
  };
  expect(first.active).toMatchObject({
    apiVersion: 3,
    runFingerprint: originalFingerprint,
  });
  expect(first.baseline).toMatchObject({ apiVersion: 1 });
  expect(first.baseline).not.toHaveProperty("runFingerprint");
  const rows = page.getByRole("table", { name: "Exact return alignment" });
  await expect(rows.getByRole("row", { name: /^1\/2 0 1 /u })).toBeVisible();
  await expect(rows.getByRole("row", { name: /^2\/1 2 — /u })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Paired results" }),
  ).toContainText("Candidate RTP");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => window.innerWidth),
  );

  let hold!: () => void;
  const gate = new Promise<void>((resolve) => {
    hold = resolve;
  });
  let sent!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    sent = resolve;
  });
  let finished!: () => void;
  const released = new Promise<void>((resolve) => {
    finished = resolve;
  });
  await page.route(
    "**/api/v3/compare",
    async (route) => {
      const response = await route.fetch();
      sent();
      await gate;
      try {
        await route.fulfill({ response });
      } finally {
        finished();
      }
    },
    { times: 1 },
  );
  await baseline.selectOption("symbol-sample");
  await intercepted;
  try {
    await expect(rows).toHaveCount(0);
    await model(page).selectOption("2");
    await expect(history(page).locator("option:checked")).toHaveText(
      "Symbol starter",
    );
    await expect(rows).toHaveCount(0);
  } finally {
    hold();
    await released;
  }
  await button(page, "Compare").click();
  await expect(baseline).toHaveValue("");
  compared = responseFor(page, "compare");
  await baseline.selectOption(reel);
  reply = await compared;
  expect(reply.status()).toBe(200);
  const second = reply.request().postDataJSON() as {
    active: unknown;
    baseline: unknown;
  };
  expect(second.active).toMatchObject({ apiVersion: 2 });
  expect(second.active).not.toHaveProperty("runFingerprint");
  expect(second.baseline).toMatchObject({
    apiVersion: 3,
    runFingerprint: originalFingerprint,
  });
  await expect(rows).toBeVisible();

  await page.route(
    "**/api/v3/compare",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...body, sharedSeeds: 499_999 },
      });
    },
    { times: 1 },
  );
  await baseline.selectOption("fixed-sample");
  await expect(page.getByRole("alert")).toContainText("service evidence");
  await expect(rows).toHaveCount(0);
  await model(page).selectOption("3");
  await expect(history(page)).toHaveValue(reel);
  await expect(page.getByText("112.5%", { exact: true })).toBeVisible();
});

test("keeps the reel entry out of the release build and the ordinary model picker", async ({
  page,
}) => {
  const releases = process.env.EMOTIONA_E2E_STATIC_DIR;
  if (!releases) throw new Error("The release build directory is required.");
  await expect(stat(join(releases, workspacePath))).rejects.toHaveProperty(
    "code",
    "ENOENT",
  );
  const manifest = await readFile(
    join(releases, ".vite", "manifest.json"),
    "utf8",
  );
  expect(
    Object.keys(JSON.parse(manifest) as Record<string, unknown>),
  ).not.toContain(workspacePath.slice(1));

  await page.goto("/");
  await button(page, "Create your game").click();
  const name = page.getByRole("textbox", { name: "Game name" });
  await name.fill("Release model options");
  await name.press("Enter");
  const picker = page.getByRole("combobox", { name: "Generation model" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option", { name: "Reel strips" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: /reel strips/u })).toHaveCount(
    0,
  );
});

test("compares both reel fingerprints and shows only the submitted changes", async ({
  page,
}) => {
  await open(page);
  const source = await generate(page);
  const file = page.getByLabel("Import reel bundle");
  const contents = await readFile(
    new URL("../../../docs/reel-strips/v3/examples.json", import.meta.url),
    "utf8",
  );
  const exchanges = JSON.parse(contents) as {
    name: string;
    response: { body: unknown };
  }[];
  async function importDocument(name: string) {
    const example = exchanges.find((exchange) => exchange.name === name);
    if (!example) throw new Error("Missing documented bundle " + name);
    await file.setInputFiles({
      name: "comparison.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(example.response.body)),
    });
    await expect(page.getByText("Replay verified.")).toBeVisible();
    await button(page, "Compare").click();
    const comparison = responseFor(page, "compare");
    await page
      .getByRole("combobox", { name: "Baseline run" })
      .selectOption(source);
    const response = await comparison;
    expect(response.status()).toBe(200);
    const request = response.request().postDataJSON() as {
      active: unknown;
      baseline: unknown;
    };
    expect(request.active).toMatchObject({
      apiVersion: 3,
      runFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(request.baseline).toMatchObject({
      apiVersion: 3,
      runFingerprint: originalFingerprint,
    });
    return page.getByRole("region", { name: "Reel changes" });
  }

  const rotated = await importDocument("export-rotated-starter");
  await expect(rotated.getByRole("listitem")).toHaveCount(1);
  await expect(rotated).toContainText("Reel 1 reordered");
  const relabeled = await importDocument("export-relabeled-starter");
  await expect(relabeled.getByRole("listitem")).toHaveCount(2);
  await expect(relabeled).toContainText("Artwork changed");
  await expect(relabeled).toContainText("Label changed");
});
