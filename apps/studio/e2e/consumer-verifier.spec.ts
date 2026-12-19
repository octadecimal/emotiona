import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

const DESKTOP_VIEWPORT = { width: 1440, height: 800 } as const;
const PHONE_VIEWPORT = { width: 390, height: 844 } as const;

const V8_FIXTURE_PATH = resolve(
  import.meta.dirname,
  "../../../crates/emotiona-export/tests/fixtures/run-v8-composed-per-bucket.tar",
);

function releaseOrigin(): string | null {
  const port = process.env.EMOTIONA_E2E_API_PORT;
  return port ? `http://127.0.0.1:${port}` : null;
}

function verifyUrl(): string {
  const origin = releaseOrigin();
  return origin ? `${origin}/verify` : "/verify";
}

function viewportForProject(isMobile: boolean) {
  return isMobile ? PHONE_VIEWPORT : DESKTOP_VIEWPORT;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function expectTouchTargetHeight(
  locator: Locator,
  label: string,
): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `Expected bounding box for ${label}`).not.toBeNull();
  expect(
    box!.height,
    `Expected touch target height >= 44px for ${label}, got ${box!.height}px`,
  ).toBeGreaterThanOrEqual(44);
}

test("serves /verify publicly without authentication on the Rust release server while keeping Studio gated", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(viewportForProject(isMobile));
  const origin = releaseOrigin();
  const targetVerify = verifyUrl();

  const response = await page.goto(targetVerify, { waitUntil: "networkidle" });
  expect(response).not.toBeNull();
  expect(response!.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Drop an Emotiona archive to verify" }),
  ).toBeVisible();
  await expect(
    page.getByText("100% offline — processed locally in your browser"),
  ).toBeVisible();

  // Studio private routes and API stay strictly gated when unauthenticated.
  const privateRoot = origin ? `${origin}/` : "/";
  await page.goto(privateRoot);
  await expect(
    page.getByRole("heading", { name: "Sign in to Emotiona Studio" }),
  ).toBeVisible();
  await expect(page.getByLabel("Username")).toBeVisible();

  const authCheck = await page.request.get(
    origin ? `${origin}/api/auth/me` : "/api/auth/me",
  );
  expect(authCheck.status()).toBe(401);
});

test("runs offline verification, Playtest, Round Replay, and Archive Files with zero network requests", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(viewportForProject(isMobile));
  await page.goto(verifyUrl(), { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "Drop an Emotiona archive to verify" }),
  ).toBeVisible();

  const observedRequests: Array<{
    readonly url: string;
    readonly resourceType: string;
  }> = [];
  page.on("request", (request) => {
    observedRequests.push({
      url: request.url(),
      resourceType: request.resourceType(),
    });
  });

  // Load bundled Composed Features (v8) sample inline with zero network requests.
  await page.getByRole("button", { name: /Composed Features \(v8\)/i }).click();

  await expect(page.getByText("Verified Archive")).toBeVisible();

  const expectedStages = [
    "container",
    "digests",
    "canonicalJson",
    "identities",
    "distributionMath",
    "supplements",
    "eventLedger",
  ] as const;
  for (const stage of expectedStages) {
    await expect(
      page.locator(`[data-stage="${stage}"][data-status="pass"]`),
    ).toBeVisible();
  }

  const identities = page.getByLabel("Cryptographic identities");
  await expect(identities.getByText("mathHash")).toBeVisible();
  await expect(identities.getByText("planHash")).toBeVisible();
  await expect(identities.getByText("runHash")).toBeVisible();
  await expect(identities.getByText("checkpointSha256")).toBeVisible();

  // Offline Playtest: run spins and verify metrics + cabinet render.
  await page.getByRole("tab", { name: "Offline Playtest" }).click();
  const spinButton = page.getByRole("button", { name: "Spin (1.00×)" });
  await spinButton.click();
  await spinButton.click();
  await spinButton.click();

  const metrics = page.getByLabel("Playtest session metrics");
  await expect(metrics.getByText("3", { exact: true })).toBeVisible();
  await expect(metrics).toContainText(/%/u);
  await expect(page.getByLabel("Playtest cabinet grid")).toBeVisible();
  await expect(
    page
      .getByLabel("Playtest cabinet grid")
      .locator(".verifier-grid-cell")
      .first(),
  ).toBeVisible();

  // Jump directly into Round Replay and step forward, back, and seek.
  await page.getByRole("button", { name: "Inspect in Replay →" }).click();
  await expect(page.getByRole("tab", { name: "Round Replay" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  const scrubber = page.getByLabel("Event timeline scrubber");
  await expect(scrubber).toBeVisible();
  await expect(scrubber).toHaveValue("0");

  await page.getByRole("button", { name: "Step Forward" }).click();
  await expect(scrubber).toHaveValue("1");

  await page.getByRole("button", { name: "Step Back" }).click();
  await expect(scrubber).toHaveValue("0");

  const maxStep = await scrubber.getAttribute("max");
  expect(Number(maxStep)).toBeGreaterThan(1);
  await scrubber.fill(maxStep!);
  await expect(scrubber).toHaveValue(maxStep!);
  await expect(
    page.getByText(`seq #${maxStep}`, { exact: true }),
  ).toBeVisible();

  // Switch to Archive Files tab and inspect paginated pool.ndjson.
  await page.getByRole("tab", { name: "Archive Files" }).click();
  const filesList = page.getByLabel("Verified archive files");
  await expect(filesList.getByText("manifest.json")).toBeVisible();
  await expect(filesList.getByText("pool.ndjson")).toBeVisible();
  await expect(filesList.getByText("events.ndjson")).toBeVisible();
  await filesList.getByText("pool.ndjson").click();
  await expect(page.getByText(/Records 1–/u)).toBeVisible();

  // Zero /api/*, .tar, or non-font network requests occurred during offline verification/playtest/replay.
  expect(
    observedRequests.filter(
      ({ url }) => url.includes("/api/") || url.endsWith(".tar"),
    ),
  ).toEqual([]);
  expect(
    observedRequests.filter(({ resourceType }) => resourceType !== "font"),
  ).toEqual([]);
});

test("verifies uploaded valid v8 .tar and rejects tampered .tar with structured failure diagnostics", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(viewportForProject(isMobile));
  await page.goto(verifyUrl(), { waitUntil: "networkidle" });

  const fileInput = page.getByLabel("Choose an Emotiona .tar archive");

  // 1. Upload real Rust-generated v8 golden archive.
  await fileInput.setInputFiles(V8_FIXTURE_PATH);
  await expect(page.getByText("Verified Archive")).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Offline Playtest" }),
  ).toBeEnabled();
  await expect(page.getByRole("tab", { name: "Round Replay" })).toBeEnabled();

  // 2. Upload an in-memory tampered archive (flip a byte inside manifest.json).
  const validBytes = new Uint8Array(readFileSync(V8_FIXTURE_PATH));
  const tamperedBytes = Buffer.from(validBytes);
  tamperedBytes[512 + 24] = (tamperedBytes[512 + 24]! ^ 0xff) & 0xff;

  await fileInput.setInputFiles({
    name: "tampered.tar",
    mimeType: "application/x-tar",
    buffer: tamperedBytes,
  });

  await expect(page.getByText("Verification Failed")).toBeVisible();
  await expect(page.locator('[data-status="fail"]').first()).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Offline Playtest" }),
  ).toBeDisabled();
  await expect(page.getByRole("tab", { name: "Round Replay" })).toBeDisabled();
  await expect(
    page.getByRole("tab", { name: "Overview & Pool" }),
  ).toBeDisabled();
  await expect(page.getByRole("tab", { name: "Archive Files" })).toBeDisabled();
});

test("maintains zero horizontal overflow and >= 44px touch targets at phone width (390x844)", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone-only viewport check");
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto(verifyUrl(), { waitUntil: "networkidle" });
  await expectNoHorizontalOverflow(page);

  const sampleButtons = page.locator(".verifier-sample-button");
  const sampleCount = await sampleButtons.count();
  expect(sampleCount).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < sampleCount; i += 1) {
    await expectTouchTargetHeight(sampleButtons.nth(i), `sample button #${i}`);
  }

  await page.getByRole("button", { name: /Composed Features \(v8\)/i }).click();
  await expect(page.getByText("Verified Archive")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await expectTouchTargetHeight(
    page.locator(".verifier-boundary-summary"),
    "Offline Verification Boundary summary",
  );

  const tabs = page.getByRole("tab");
  const tabCount = await tabs.count();
  expect(tabCount).toBe(4);
  for (let i = 0; i < tabCount; i += 1) {
    await expectTouchTargetHeight(tabs.nth(i), `workspace tab #${i}`);
  }

  await page.getByRole("tab", { name: "Offline Playtest" }).click();
  await expectNoHorizontalOverflow(page);
  const spinButton = page.getByRole("button", { name: "Spin (1.00×)" });
  await expectTouchTargetHeight(spinButton, "Spin button");
  await spinButton.click();
  await expectNoHorizontalOverflow(page);

  const inspectReplayBtn = page.getByRole("button", {
    name: "Inspect in Replay →",
  });
  await expectTouchTargetHeight(inspectReplayBtn, "Inspect in Replay button");
  await inspectReplayBtn.click();
  await expectNoHorizontalOverflow(page);

  for (const label of ["Play", "Step Back", "Step Forward", "Restart"]) {
    await expectTouchTargetHeight(
      page.getByRole("button", { name: label, exact: true }),
      `Replay control ${label}`,
    );
  }
  await expectTouchTargetHeight(
    page.locator(".verifier-raw-event > summary"),
    "Raw Event JSON summary",
  );
});

test("navigates from signed-in Studio Export Open Offline Verifier handoff link to /verify", async ({
  page,
  isMobile,
}, info) => {
  await page.setViewportSize(viewportForProject(isMobile));
  const account =
    info.project.name === "desktop" ? "verifier-desktop" : "verifier-phone";

  await page.goto("/");
  await page.getByLabel("Username").fill(account);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Start Pocket Lines", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Export", exact: true })
    .click();

  const verifierLink = page.getByRole("link", {
    name: "Open Offline Verifier",
  });
  await expect(verifierLink).toBeVisible();
  await expect(verifierLink).toHaveAttribute("href", "/verify");
  await expect(verifierLink).toHaveAttribute("target", "_blank");

  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    verifierLink.click(),
  ]);
  await expect(popup).toHaveURL(/\/verify$/u);
  await expect(
    popup.getByRole("heading", { name: "Drop an Emotiona archive to verify" }),
  ).toBeVisible();
  await popup.close();
});
