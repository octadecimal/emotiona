import { expect, test } from "@playwright/test";
import type {
  APIRequestContext,
  Locator,
  Page,
  TestInfo,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { AdminOpsSnapshot } from "../src/accounts/ops-client";
import { openStage } from "./studio-panels";

test.use({
  storageState: { cookies: [], origins: [] },
  reducedMotion: "reduce",
});

const SESSION_COOKIE = "__Host-emotiona_session";
const REDACTED_ACCOUNT = "Unknown account (redacted)";
const FORBIDDEN_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "token",
  "tokenHash",
  "token_hash",
]);

const welcome = (page: Page) =>
  page.getByRole("heading", { name: "Your games", exact: true });

function projectTag(testInfo: TestInfo): string {
  return testInfo.project.name === "desktop" ? "d" : "p";
}

function uniqueMember(testInfo: TestInfo, slot: string): string {
  const name = `ops-${projectTag(testInfo)}-${slot}-${randomUUID().slice(0, 6)}`;
  expect(name.length).toBeLessThanOrEqual(32);
  return name;
}

/**
 * Generates an isolated RFC 5737 IPv4 address per Playwright project, test
 * slot, retry, and repeat iteration so `Key::Address` buckets never collide
 * with `127.0.0.1` or parallel specs.
 */
function uniqueTestIp(testInfo: TestInfo, slot: number): string {
  const prefix =
    testInfo.project.name === "desktop" ? "198.51.100" : "203.0.113";
  const octet =
    10 + slot + testInfo.retry * 20 + (testInfo.repeatEachIndex % 3) * 60;
  expect(octet).toBeGreaterThan(0);
  expect(octet).toBeLessThan(255);
  return `${prefix}.${octet}`;
}

async function signInUi(page: Page, username: string, password: string) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/u);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(welcome(page)).toBeVisible();
}

async function addMemberUi(page: Page, username: string, password: string) {
  const heading = page.getByRole("heading", { name: "Accounts", exact: true });
  if (!(await heading.isVisible())) {
    await page.getByRole("button", { name: "Accounts", exact: true }).click();
    await expect(heading).toBeVisible();
  }
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  const form = page.getByRole("form", { name: "Add a member" });
  await form.getByLabel("Username").fill(username);
  await form.getByLabel("Initial password").fill(password);
  await form.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText(`Added ${username}.`)).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
}

async function readSessionCookieToken(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  const cookie = cookies.find((item) => item.name === SESSION_COOKIE);
  expect(cookie?.value).toBeTruthy();
  return cookie?.value ?? "";
}

async function sendFailedLoginProbe(
  request: APIRequestContext,
  origin: string,
  clientIp: string,
  username: string,
  password: string,
) {
  const response = await request.post("/api/auth/login", {
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "CF-Connecting-IP": clientIp,
    },
    data: { username, password },
  });
  expect(response.status()).toBe(401);
}

async function gamesOp(page: Page, operation: object) {
  return page.evaluate(async (payload) => {
    const listResponse = await fetch("/api/games", { cache: "no-store" });
    const { context } = (await listResponse.json()) as { context: string };
    const response = await fetch("/api/games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, context, operation: payload }),
    });
    return {
      status: response.status,
      data: (await response.json()) as Record<string, unknown>,
    };
  }, operation);
}

async function deleteGameBestEffort(page: Page, gameId: string | null) {
  if (!gameId) return;
  await gamesOp(page, {
    type: "deleteGame",
    gameId,
    operationId: randomUUID(),
  }).catch(() => undefined);
}

async function openRunRail(page: Page) {
  const presets = page.getByRole("group", { name: "Budget preset" });
  if (await presets.isVisible().catch(() => false)) return;
  const runTab = page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
    await expect(presets).toBeVisible();
    return;
  }
  const budgetBtn = page
    .getByRole("region", { name: "Live search" })
    .getByRole("button", { name: "Budget", exact: true });
  await expect(budgetBtn).toBeVisible({ timeout: 30_000 });
  await budgetBtn.click();
  await expect(presets).toBeVisible();
}

function assertNoSecretFieldsOrValues(
  value: unknown,
  forbiddenExactValues: ReadonlySet<string>,
) {
  if (typeof value === "string") {
    expect(forbiddenExactValues.has(value)).toBe(false);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoSecretFieldsOrValues(item, forbiddenExactValues);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value)) {
      expect(FORBIDDEN_KEYS.has(key)).toBe(false);
      assertNoSecretFieldsOrValues(nested, forbiddenExactValues);
    }
  }
}

async function expandList(list: Locator) {
  await expect(list).toBeVisible();
  const toggle = list
    .locator("..")
    .getByRole("button", { name: "Show all", exact: true });
  if (await toggle.isVisible()) await toggle.click();
}

async function waitForOperationsReady(page: Page): Promise<Locator> {
  await expect(
    page.getByRole("heading", { name: "Operations", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Operations status" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Refresh", exact: true }),
  ).toHaveAttribute("aria-busy", "false");
  return page.getByRole("tabpanel", { name: "Operations" });
}

test("enforces root-only access, HTTP method/cache headers, and secret redaction on /api/admin/ops", async ({
  page,
  browser,
  baseURL,
  request,
}, testInfo) => {
  const suffix = randomUUID().slice(0, 8);
  const member = uniqueMember(testInfo, "sec");
  const memberPassword = `MemberPass!${suffix}`;
  const sentinelPasswordLike = `Sentinel!Secret#Pass99-${suffix}`;
  const sentinelValidUnknown = `ops-unk-${projectTag(testInfo)}-${suffix}`;
  const clientIp = uniqueTestIp(testInfo, 1);

  let opsRequestCount = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/admin/ops") {
      opsRequestCount += 1;
    }
  });

  await signInUi(page, "studio-root", "test");
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();
  await addMemberUi(page, member, memberPassword);

  // Landing on the Accounts tab must not issue any /api/admin/ops requests.
  expect(opsRequestCount).toBe(0);

  const origin = new URL(page.url()).origin;
  const rootSessionToken = await readSessionCookieToken(page);

  const memberContext = await browser.newContext({
    baseURL: baseURL ?? origin,
    viewport: { width: 1280, height: 800 },
    storageState: { cookies: [], origins: [] },
  });
  try {
    const memberPage = await memberContext.newPage();
    await signInUi(memberPage, member, memberPassword);

    // Non-root member sees no Accounts button and receives 403 on GET /api/admin/ops.
    await expect(
      memberPage.getByRole("button", { name: "Accounts", exact: true }),
    ).toHaveCount(0);
    const memberOps = await memberPage.evaluate(async () => {
      const response = await fetch("/api/admin/ops");
      return {
        status: response.status,
        cacheControl: response.headers.get("cache-control"),
        body: (await response.json()) as {
          error?: { code?: string };
        },
      };
    });
    expect(memberOps.status).toBe(403);
    expect(memberOps.cacheControl).toBe("no-store");
    expect(memberOps.body.error?.code).toBe("forbidden");

    const memberSessionToken = await readSessionCookieToken(memberPage);

    // Trigger failed login probes for known member, password-like sentinel, and
    // valid-shaped unknown username using the test's isolated RFC 5737 IP.
    await sendFailedLoginProbe(request, origin, clientIp, member, "wrong-pass");
    await sendFailedLoginProbe(
      request,
      origin,
      clientIp,
      sentinelPasswordLike,
      "wrong-pass",
    );
    await sendFailedLoginProbe(
      request,
      origin,
      clientIp,
      sentinelValidUnknown,
      "wrong-pass",
    );

    // Same-origin POST /api/admin/ops must return 405 with Allow: GET, HEAD and no-store.
    const postOps = await page.evaluate(async () => {
      const response = await fetch("/api/admin/ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return {
        status: response.status,
        allow: response.headers.get("allow"),
        cacheControl: response.headers.get("cache-control"),
        body: (await response.json()) as {
          error?: { code?: string };
        },
      };
    });
    expect(postOps.status).toBe(405);
    expect(postOps.allow).toBe("GET, HEAD");
    expect(postOps.cacheControl).toBe("no-store");
    expect(postOps.body.error?.code).toBe("method_not_allowed");

    // Root GET /api/admin/ops returns 200, no-store, schemaVersion 1, and zero secret leakage.
    const rootOps = await page.evaluate(async () => {
      const response = await fetch("/api/admin/ops");
      return {
        status: response.status,
        cacheControl: response.headers.get("cache-control"),
        rawText: await response.text(),
      };
    });
    expect(rootOps.status).toBe(200);
    expect(rootOps.cacheControl).toBe("no-store");

    const parsed = JSON.parse(rootOps.rawText) as AdminOpsSnapshot;
    expect(parsed.schemaVersion).toBe(1);

    // Serialized payload must never leak passwords, hashes, session tokens, or unknown usernames
    // (including lowercased variants produced by `limiter_name`).
    const lowerRawText = rootOps.rawText.toLowerCase();
    expect(rootOps.rawText).not.toContain('"test"');
    expect(rootOps.rawText).not.toContain(memberPassword);
    expect(lowerRawText).not.toContain("$argon2");
    expect(rootOps.rawText).not.toContain(rootSessionToken);
    expect(rootOps.rawText).not.toContain(memberSessionToken);
    expect(lowerRawText).not.toContain(sentinelPasswordLike.toLowerCase());
    expect(lowerRawText).not.toContain(sentinelValidUnknown.toLowerCase());
    assertNoSecretFieldsOrValues(
      parsed,
      new Set([
        "test",
        memberPassword,
        rootSessionToken,
        memberSessionToken,
        sentinelPasswordLike,
        sentinelPasswordLike.toLowerCase(),
        sentinelValidUnknown,
        sentinelValidUnknown.toLowerCase(),
      ]),
    );

    // Verify expected rate-limit buckets and redacted unknown entries are present.
    const ipBucket = parsed.auth.rateLimits.activeBuckets.find(
      (bucket) => bucket.keyType === "address" && bucket.address === clientIp,
    );
    expect(ipBucket).toBeDefined();
    expect(ipBucket?.failures).toBe(3);

    const memberBucket = parsed.auth.rateLimits.activeBuckets.find(
      (bucket) => bucket.keyType === "username" && bucket.username === member,
    );
    expect(memberBucket).toBeDefined();
    expect(memberBucket?.knownAccount).toBe(true);
    expect(memberBucket?.failures).toBe(1);

    const unknownBucket = parsed.auth.rateLimits.activeBuckets.find(
      (bucket) =>
        bucket.keyType === "username" &&
        bucket.knownAccount === false &&
        bucket.username === null,
    );
    expect(unknownBucket).toBeDefined();

    const ipFailures = parsed.auth.rateLimits.recentFailures.filter(
      (failure) => failure.client === clientIp,
    );
    expect(ipFailures.length).toBeGreaterThanOrEqual(3);
    expect(
      ipFailures.some(
        (failure) => failure.knownAccount && failure.username === member,
      ),
    ).toBe(true);
    expect(
      ipFailures.filter(
        (failure) => !failure.knownAccount && failure.username === null,
      ).length,
    ).toBeGreaterThanOrEqual(2);
  } finally {
    await memberContext.close();
  }
});

test("displays live worker, storage, and auth telemetry, updates on Refresh, and fits desktop and phone viewports without overflow", async ({
  page,
  browser,
  baseURL,
  request,
}, testInfo) => {
  test.setTimeout(120_000);

  const suffix = randomUUID().slice(0, 8);
  const member = uniqueMember(testInfo, "live");
  const memberPassword = `LivePass!${suffix}`;
  const sentinelPasswordLike = `Sentinel!Secret#Live99-${suffix}`;
  const sentinelValidUnknown = `ops-unk-live-${projectTag(testInfo)}-${suffix}`;
  const clientIp = uniqueTestIp(testInfo, 2);
  const firstGameTitle = `Ops Game One ${suffix}`;
  const secondGameTitle = `Ops Game Two ${suffix}`;

  let opsRequestCount = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/admin/ops") {
      opsRequestCount += 1;
    }
  });

  await signInUi(page, "studio-root", "test");
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", exact: true }),
  ).toBeVisible();

  const tablist = page.getByRole("tablist", { name: "Admin sections" });
  const accountsTab = tablist.getByRole("tab", { name: "Accounts" });
  const operationsTab = tablist.getByRole("tab", { name: "Operations" });
  await expect(accountsTab).toHaveAttribute("aria-selected", "true");
  await expect(operationsTab).toHaveAttribute("aria-selected", "false");

  await addMemberUi(page, member, memberPassword);
  expect(opsRequestCount).toBe(0);

  const origin = new URL(page.url()).origin;
  const memberContext = await browser.newContext({
    baseURL: baseURL ?? origin,
    viewport: { width: 1280, height: 800 },
    storageState: { cookies: [], origins: [] },
  });
  let firstGameId: string | null = null;
  let secondGameId: string | null = null;

  try {
    const rootSessionToken = await readSessionCookieToken(page);
    const memberPage = await memberContext.newPage();
    await signInUi(memberPage, member, memberPassword);
    const memberSessionToken = await readSessionCookieToken(memberPage);

    // Send failed login probes from the test's isolated RFC 5737 IP.
    await sendFailedLoginProbe(request, origin, clientIp, member, "bad-pass-1");
    await sendFailedLoginProbe(
      request,
      origin,
      clientIp,
      sentinelPasswordLike,
      "bad-pass-2",
    );
    await sendFailedLoginProbe(
      request,
      origin,
      clientIp,
      sentinelValidUnknown,
      "bad-pass-3",
    );

    // Create a real saved game for this member.
    const firstGame = await gamesOp(memberPage, {
      type: "create",
      operationId: randomUUID(),
      title: firstGameTitle,
      visibility: "private",
    });
    expect(firstGame.status).toBe(200);
    firstGameId = String(firstGame.data["gameId"]);

    // Run a small Preview generation job (512 seeds) so worker + storage telemetry are populated.
    await memberPage.getByRole("button", { name: "Start 5×3 Lines" }).click();
    await openStage(memberPage, "Generate");
    await openRunRail(memberPage);
    await memberPage
      .getByRole("group", { name: "Budget preset" })
      .getByRole("button", { name: "Preview", exact: true })
      .click();
    const jobResponsePromise = memberPage.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/generation/jobs" &&
        res.request().method() === "POST",
    );
    await memberPage
      .getByRole("button", { name: "Start search", exact: true })
      .click();
    const jobResponse = await jobResponsePromise;
    expect(jobResponse.status(), await jobResponse.text()).toBe(202);
    const submittedJob = (await jobResponse.json()) as { id: string };
    expect(submittedJob.id).toBeTruthy();
    await expect(memberPage.getByTestId("live-cursor")).toHaveText(
      "512 / 512",
      { timeout: 30_000 },
    );

    // Still zero /api/admin/ops calls before root switches to Operations.
    expect(opsRequestCount).toBe(0);

    // Exercise WAI-ARIA keyboard tab navigation (ArrowRight, ArrowLeft, End, Home).
    await accountsTab.focus();
    const firstOpsFetch = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/admin/ops" &&
        res.request().method() === "GET",
    );
    await accountsTab.press("ArrowRight");
    await expect(operationsTab).toHaveAttribute("aria-selected", "true");
    await expect(operationsTab).toBeFocused();
    expect((await firstOpsFetch).status()).toBe(200);
    await waitForOperationsReady(page);

    await operationsTab.press("ArrowLeft");
    await expect(accountsTab).toHaveAttribute("aria-selected", "true");
    await expect(accountsTab).toBeFocused();

    const endOpsFetch = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/admin/ops" &&
        res.request().method() === "GET",
    );
    await accountsTab.press("End");
    await expect(operationsTab).toHaveAttribute("aria-selected", "true");
    await expect(operationsTab).toBeFocused();
    expect((await endOpsFetch).status()).toBe(200);
    await waitForOperationsReady(page);

    await operationsTab.press("Home");
    await expect(accountsTab).toHaveAttribute("aria-selected", "true");
    await expect(accountsTab).toBeFocused();

    const activeOpsFetch = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/admin/ops" &&
        res.request().method() === "GET",
    );
    await operationsTab.click();
    await expect(operationsTab).toHaveAttribute("aria-selected", "true");
    expect((await activeOpsFetch).status()).toBe(200);
    const operationsPanel = await waitForOperationsReady(page);

    // Auto-refresh defaults to off.
    await expect(page.getByLabel("Auto-refresh (10s)")).not.toBeChecked();

    // Server status strip: Release, Uptime, SQLite DB + WAL, Updated.
    const serverButton = page.getByRole("button", {
      name: "Server",
      exact: true,
    });
    if (await serverButton.isVisible()) await serverButton.click();
    const statusStrip = page.getByLabel("Server status");
    await expect(statusStrip).toContainText("Release");
    await expect(statusStrip).toContainText("Uptime");
    await expect(statusStrip).toContainText(/DB · .* WAL ·/u);
    await expect(statusStrip).toContainText("Updated");
    if (await page.getByRole("dialog", { name: "Server" }).isVisible())
      await page.getByRole("button", { name: "Close details" }).click();

    // Workers & Queue section: gauges + the member's real generation job.
    await expect(
      page.getByRole("heading", { name: "Workers & Queue", exact: true }),
    ).toBeVisible();
    const jobsList = page.getByRole("list", { name: "Recent and active jobs" });
    const memberJobItem = jobsList
      .getByRole("listitem")
      .filter({ hasText: submittedJob.id });
    await expect(memberJobItem).toBeVisible();
    await expect(memberJobItem).toContainText(member);
    await expect(memberJobItem).toContainText("Generation");
    await expect(memberJobItem).toContainText("512 / 512");

    // Storage & Retention section: member's row in per-account ledger.
    await expect(
      page.getByRole("heading", { name: "Storage & Retention", exact: true }),
    ).toBeVisible();
    const ledgerTable = page.locator(
      'table[aria-label="Per-account storage and session ledger"]',
    );
    await expect(ledgerTable).toBeVisible();
    const showLedger = ledgerTable
      .locator("../..")
      .getByRole("button", { name: "Show all", exact: true });
    await expect(showLedger).toBeVisible();
    await expect(ledgerTable.locator("tbody tr")).toHaveCount(5);
    await showLedger.click();
    const memberLedgerRow = ledgerTable
      .locator("tbody tr")
      .filter({ has: page.getByText(member, { exact: true }) });
    await expect(memberLedgerRow).toHaveCount(1);
    await expect(memberLedgerRow.locator('td[data-label="Games"]')).toHaveText(
      "1 active / 0 archived",
    );
    await expect(memberLedgerRow.locator('td[data-label="Jobs"]')).toHaveText(
      /^[1-9]\d* live \(\d+ active\)$/u,
    );
    await expect(
      memberLedgerRow.locator('td[data-label="Reserved"]'),
    ).not.toContainText(/^0 B \//u);
    await expect(
      memberLedgerRow.locator('td[data-label="Sessions"]'),
    ).toHaveText("1");

    // Sessions & Auth section: active sessions, recent sign-ins, rate-limit buckets, auth failures.
    await expect(
      page.getByRole("heading", { name: "Sessions & Auth", exact: true }),
    ).toBeVisible();
    const sessionsList = page.getByRole("list", { name: "Active sessions" });
    await expandList(sessionsList);
    await expect(
      sessionsList
        .getByRole("listitem")
        .filter({ has: page.getByText(member, { exact: true }) }),
    ).toHaveCount(1);
    const signInsList = page.getByRole("list", { name: "Recent sign-ins" });
    await expandList(signInsList);
    await expect(
      signInsList
        .getByRole("listitem")
        .filter({ has: page.getByText(member, { exact: true }) })
        .first(),
    ).toBeVisible();

    const bucketsList = page.getByRole("list", {
      name: "Active rate-limit buckets",
    });
    await expandList(bucketsList);
    const ipBucketRow = bucketsList
      .getByRole("listitem")
      .filter({ has: page.getByText(clientIp, { exact: true }) });
    await expect(ipBucketRow).toHaveCount(1);
    await expect(ipBucketRow).toContainText("Address");
    await expect(ipBucketRow).toContainText("3 / 20 failures");

    const memberBucketRow = bucketsList
      .getByRole("listitem")
      .filter({ has: page.getByText(member, { exact: true }) });
    await expect(memberBucketRow).toHaveCount(1);
    await expect(memberBucketRow).toContainText("Username");
    await expect(memberBucketRow).toContainText("1 / 5 failures");

    await expect(
      bucketsList
        .getByRole("listitem")
        .filter({ has: page.getByText(REDACTED_ACCOUNT, { exact: true }) })
        .first(),
    ).toBeVisible();

    const failuresList = page.getByRole("list", {
      name: "Recent auth failures",
    });
    await expandList(failuresList);
    await expect(
      failuresList
        .getByRole("listitem")
        .filter({ has: page.getByText(clientIp, { exact: true }) })
        .filter({ has: page.getByText(member, { exact: true }) })
        .first(),
    ).toBeVisible();
    await expect(
      failuresList
        .getByRole("listitem")
        .filter({ has: page.getByText(clientIp, { exact: true }) })
        .filter({ has: page.getByText(REDACTED_ACCOUNT, { exact: true }) })
        .first(),
    ).toBeVisible();

    // Ensure zero secret, session token, or unknown-sentinel leakage anywhere in
    // the Operations DOM (visible text or HTML attributes, case-insensitively).
    const opsDomText = await operationsPanel.innerText();
    const opsDomHtml = await operationsPanel.innerHTML();
    for (const surface of [opsDomText, opsDomHtml]) {
      const lowerSurface = surface.toLowerCase();
      expect(lowerSurface).not.toContain(sentinelPasswordLike.toLowerCase());
      expect(lowerSurface).not.toContain(sentinelValidUnknown.toLowerCase());
      expect(surface).not.toContain(memberPassword);
      expect(surface).not.toContain(rootSessionToken);
      expect(surface).not.toContain(memberSessionToken);
      expect(lowerSurface).not.toContain("$argon2");
    }

    // Trigger additional live activity: save a second game + record another failed sign-in.
    const secondGame = await gamesOp(memberPage, {
      type: "create",
      operationId: randomUUID(),
      title: secondGameTitle,
      visibility: "private",
    });
    expect(secondGame.status).toBe(200);
    secondGameId = String(secondGame.data["gameId"]);
    await sendFailedLoginProbe(request, origin, clientIp, member, "bad-pass-4");

    // Click Refresh and verify monotonic updates appear in the Operations UI.
    const refreshFetch = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/admin/ops" &&
        res.request().method() === "GET",
    );
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    expect((await refreshFetch).status()).toBe(200);
    await expect(
      page.getByRole("button", { name: "Refresh", exact: true }),
    ).toHaveAttribute("aria-busy", "false");

    await expect(memberLedgerRow.locator('td[data-label="Games"]')).toHaveText(
      "2 active / 0 archived",
    );
    await expect(memberBucketRow).toContainText("2 / 5 failures");
    await expect(ipBucketRow).toContainText("4 / 20 failures");

    // Check responsive zero-overflow on the populated Operations dashboard across viewports.
    const viewports =
      testInfo.project.name === "desktop"
        ? [
            { width: 1440, height: 800 },
            { width: 390, height: 844 },
            { width: 320, height: 568 },
          ]
        : [
            { width: 320, height: 568 },
            { width: 390, height: 844 },
          ];

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expect(memberLedgerRow).toBeVisible();
      await expectNoOverflow(page);
    }
  } finally {
    const pages = memberContext.pages();
    const memberPage = pages[0];
    if (memberPage) {
      await deleteGameBestEffort(memberPage, firstGameId);
      await deleteGameBestEffort(memberPage, secondGameId);
    }
    await memberContext.close();
  }
});
