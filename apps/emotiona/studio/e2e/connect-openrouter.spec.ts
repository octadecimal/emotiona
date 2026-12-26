import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, startChatService } from "./chat-service";
import type { ChatService } from "./chat-service";
import { KEY } from "./openrouter-stand-in";

const USER = "connect-root";
const CONNECT = "/api/studio/chat/openrouter";
const RETURN = "/connect/openrouter";

let service: ChatService;
let studio = "";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  service = await startChatService(USER);
  ({ studio } = service);
});

test.afterAll(() => service.stop());

async function signedIn(page: Page) {
  await signIn(page, USER);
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
  await signedIn(page);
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
  expect(service.log()).toContain(
    `chat: openrouter account=${USER} result=connected`,
  );
  expect(service.log()).not.toContain(KEY);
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
  await signedIn(tab);
  expect(await ask(tab)).toMatchObject({ connected: false });
  const again = await start(tab);
  await again.getByRole("link", { name: "Approve" }).click();
  await expect(
    again.getByRole("heading", { name: "OpenRouter is connected" }),
  ).toBeInViewport();
});
