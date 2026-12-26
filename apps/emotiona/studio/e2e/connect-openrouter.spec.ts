import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// Coming back from another site, a real browser leaves out the SameSite=Strict
// session cookie. This journey therefore needs two sites, and "localhost" and
// "127.0.0.1" are two. Studio is on the first and a stand-in for OpenRouter on
// the second. The service is this file's own, with its own secret and account.
const API_BIN = process.env.EMOTIONA_E2E_API_BIN ?? "";
const STATIC_DIR = process.env.EMOTIONA_E2E_STATIC_DIR ?? "";
const USER = "connect-root";
const KEY = "sk-or-v1-browser-test";
const CONNECT = "/api/studio/chat/openrouter";
const RETURN = "/connect/openrouter";

let dataDir = "";
let openrouter: Server;
let service: ChildProcess;
let studio = "";
let log = "";
/** The code that each PKCE challenge was given. */
const codes = new Map<string, string>();

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

async function readText(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return body;
}

/** The approval page and the exchange, as OpenRouter documents them. */
function standIn(): Server {
  return createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const query = (name: string) => url.searchParams.get(name) ?? "";
    if (url.pathname === "/auth") {
      const code = `code-${randomBytes(8).toString("hex")}`;
      codes.set(query("code_challenge"), code);
      const back = query("callback_url");
      response.setHeader("Content-Type", "text/html");
      response.end(
        `<p>${query("limit")} USD, ${query("expiration")}</p>
         <a href="${back}?code=${code}&amp;state=${query("state")}">Approve</a>
         <a href="${back}">Deny</a>`,
      );
      return;
    }
    void readText(request).then((body) => {
      const { code, code_verifier = "" } = JSON.parse(body) as {
        code?: string;
        code_verifier?: string;
      };
      const challenge = createHash("sha256")
        .update(code_verifier)
        .digest("base64url");
      const known = code !== undefined && codes.get(challenge) === code;
      codes.delete(challenge);
      response.writeHead(known ? 200 : 403, {
        "Content-Type": "application/json",
      });
      response.end(JSON.stringify(known ? { key: KEY } : {}));
    });
  });
}

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "emotiona-connect-"));
  openrouter = standIn();
  await new Promise<void>((done) => openrouter.listen(0, "127.0.0.1", done));
  const { port } = openrouter.address() as AddressInfo;
  const env = {
    ...process.env,
    EMOTIONA_ADDR: "127.0.0.1:0",
    EMOTIONA_DATA_DIR: dataDir,
    EMOTIONA_STATIC_DIR: STATIC_DIR,
    EMOTIONA_KEY_ENCRYPTION_SECRET: randomBytes(32).toString("hex"),
    EMOTIONA_OPENROUTER_ORIGIN: `http://127.0.0.1:${port}`,
  };
  const created = spawnSync(API_BIN, ["create-root", USER], {
    env,
    input: "test\n",
    encoding: "utf8",
  });
  expect(created.status, created.stderr).toBe(0);

  service = spawn(API_BIN, [], { env, stdio: ["ignore", "ignore", "pipe"] });
  service.stderr?.on("data", (chunk) => (log += String(chunk)));
  await expect
    .poll(() => /listening on 127\.0\.0\.1:(\d+)/u.exec(log)?.[1], {
      timeout: 30_000,
    })
    .toBeDefined();
  const address = /listening on 127\.0\.0\.1:(\d+)/u.exec(log)!;
  studio = `http://localhost:${address[1]!}`;
});

test.afterAll(async () => {
  if (service.exitCode === null) {
    const exited = new Promise((done) => service.once("exit", done));
    service.kill();
    await exited;
  }
  openrouter.closeAllConnections();
  openrouter.close();
  // SQLite files can stay locked for a moment after the exit on Windows.
  await rm(dataDir, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
});

async function signIn(page: Page) {
  await page.getByLabel("Username").fill(USER);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

/** Asks the service from Studio's own page, as Studio does. */
function ask(page: Page, action = ""): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ([path, post]) => {
      const response = await fetch(path, {
        ...(post && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      });
      return (await response.json()) as Record<string, unknown>;
    },
    [`${CONNECT}${action}`, action !== ""] as const,
  );
}

/** Starts to connect, and returns the new tab with OpenRouter in it. */
async function start(page: Page): Promise<Page> {
  const { url } = await ask(page, "/start");
  const opened = page.context().waitForEvent("page");
  await page.evaluate((address) => void window.open(address), String(url));
  const tab = await opened;
  await expect(tab.getByText("5 USD, 90-days")).toBeVisible();
  return tab;
}

test.beforeEach(async ({ page }) => {
  await page.goto(`${studio}/sign-in`);
  await signIn(page);
  await ask(page, "/disconnect");
});

test("connects although the return from OpenRouter carries no session", async ({
  page,
}) => {
  const bodies: Promise<string>[] = [];
  page.context().on("response", (response) => {
    if (response.url().startsWith(studio))
      bodies.push(response.text().catch(() => ""));
  });
  const tab = await start(page);
  const referers: Promise<string | null>[] = [];
  tab.on("request", (request) => {
    if (request.url().startsWith(studio))
      referers.push(request.headerValue("referer"));
  });
  const returned = tab.waitForRequest((request) =>
    request.url().startsWith(`${studio}${RETURN}?code=`),
  );
  const posted = tab.waitForRequest(`${studio}${CONNECT}/finish`);
  await tab.getByRole("link", { name: "Approve" }).click();

  // The cookie rule itself: absent on the return, present on our own request.
  expect(await (await returned).headerValue("cookie")).toBeNull();
  expect(await (await posted).headerValue("cookie")).toContain(
    "__Host-emotiona_session=",
  );
  await expect(
    tab.getByRole("heading", { name: "OpenRouter is connected" }),
  ).toBeInViewport();
  expect(tab.url()).toBe(`${studio}${RETURN}`);
  expect(await ask(page)).toEqual({
    available: true,
    connected: true,
    attempt: "connected",
  });

  const overflow = await tab.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Neither the code nor the key went anywhere else.
  for (const referer of await Promise.all(referers))
    expect(referer ?? "").not.toContain("code");
  expect(bodies.length).toBeGreaterThan(0);
  expect((await Promise.all(bodies)).join("\n")).not.toContain(KEY);
  expect(
    JSON.stringify(await page.context().storageState({ indexedDB: true })),
  ).not.toContain(KEY);
  expect(log).toContain(`chat: openrouter account=${USER} result=connected`);
  expect(log).not.toContain(KEY);
});

test("says that OpenRouter is not connected after a refusal", async ({
  page,
}) => {
  const tab = await start(page);
  await tab.getByRole("link", { name: "Deny" }).click();
  await expect(
    tab.getByRole("heading", { name: "Not connected" }),
  ).toBeInViewport();
  expect(await ask(page)).toEqual({
    available: true,
    connected: false,
    attempt: "refused",
  });
});

test("refuses a return that comes after a cancel", async ({ page }) => {
  const tab = await start(page);
  await ask(page, "/cancel");
  await tab.getByRole("link", { name: "Approve" }).click();
  await expect(
    tab.getByRole("heading", { name: "This connection attempt has ended" }),
  ).toBeInViewport();
  expect(await ask(page)).toEqual({
    available: true,
    connected: false,
    attempt: "none",
  });
});

test("asks a signed-out visitor to sign in there and start again", async ({
  page,
}) => {
  const tab = await start(page);
  await page.context().clearCookies();
  await tab.getByRole("link", { name: "Approve" }).click();
  await expect(
    tab.getByRole("heading", { name: "Sign in to connect" }),
  ).toBeInViewport();
  expect(tab.url()).toBe(`${studio}${RETURN}`);

  await tab.getByRole("link", { name: "Sign in" }).click();
  await signIn(tab);
  expect(await ask(tab)).toMatchObject({ connected: false });
  const again = await start(tab);
  await again.getByRole("link", { name: "Approve" }).click();
  await expect(
    again.getByRole("heading", { name: "OpenRouter is connected" }),
  ).toBeInViewport();
});
