import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

const SESSION_COOKIE = "__Host-emotiona_session";
const welcome = (page: Page) =>
  page.getByRole("heading", { name: "Emotiona Studio", exact: true });

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectSignedInLayout(page: Page) {
  await expect(welcome(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeInViewport();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("keeps the Emotiona Studio brand together in the sign-in heading", async ({
  page,
}) => {
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/sign-in");

    const heading = page.getByRole("heading", {
      name: "Sign in to Emotiona Studio",
    });
    await expect(heading).toBeVisible();
    const wordTops = await heading.evaluate((element) => {
      return ["Emotiona", "Studio"].map((word) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let textNode: Node | null = null;
        let start = -1;
        while (walker.nextNode()) {
          const candidate = walker.currentNode;
          const index = candidate.textContent?.indexOf(word) ?? -1;
          if (index >= 0) {
            textNode = candidate;
            start = index;
            break;
          }
        }
        if (!textNode) throw new Error(`Could not find ${word} in the heading`);
        const range = document.createRange();
        range.setStart(textNode, start);
        range.setEnd(textNode, start + word.length);
        return range.getBoundingClientRect().top;
      });
    });
    expect(wordTops[0]).toBe(wordTops[1]);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test("redirects a deep link to sign-in and returns after signing in", async ({
  page,
}) => {
  await page.goto("/workspace?from=link");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fworkspace%3Ffrom%3Dlink$/u);
  await expect(
    page.getByRole("heading", { name: "Sign in to Emotiona Studio" }),
  ).toBeVisible();
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(welcome(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);

  await signIn(page, "studio-guest", "wrong");
  await expect(page.getByRole("alert")).toHaveText(
    "The username or password is incorrect.",
  );

  await signIn(page, "studio-member", "test");
  await expect(page).toHaveURL(/\/workspace\?from=link$/u);
  await expectSignedInLayout(page);
});

async function signInAtRoot(page: Page) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/u);
  await signIn(page, "studio-member", "test");
  await expect(welcome(page)).toBeVisible();
}

test("signs out and blocks the API", async ({ page }) => {
  await signInAtRoot(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in\?signed-out=1$/u);
  await expect(page.getByText("You signed out.")).toBeVisible();

  const origin = new URL(page.url()).origin;
  const plan = await page.request.post("/api/v1/plan", {
    headers: { Origin: origin, "Content-Type": "application/json" },
    data: {},
  });
  expect(plan.status()).toBe(401);
});

test("returns to sign-in when the session expires", async ({
  page,
  context,
}) => {
  await signInAtRoot(page);
  // A well-formed token the server does not know, as after server-side expiry.
  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: "A".repeat(43),
      domain: new URL(page.url()).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await page.getByRole("button", { name: "Quick start" }).click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await page.getByRole("button", { name: "Start search", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\?expired=1/u);
  await expect(
    page.getByText("Your session ended. Sign in again to continue."),
  ).toBeVisible();

  await signIn(page, "studio-member", "test");
  await expect(
    page.getByRole("heading", { name: "Generate", exact: true }),
  ).toBeVisible();
});

test.describe("release server", () => {
  const staticDir = process.env.EMOTIONA_E2E_STATIC_DIR ?? "";
  const apiPort = Number(process.env.EMOTIONA_E2E_API_PORT ?? 44178);
  test.use({ baseURL: `http://127.0.0.1:${apiPort}` });

  test("shows only sign-in to signed-out visitors and Studio after sign-in", async ({
    page,
  }) => {
    const manifest = JSON.parse(
      readFileSync(join(staticDir, ".vite", "manifest.json"), "utf8"),
    ) as Record<string, { file: string }>;
    const studioEntry = manifest["index.html"]?.file;
    expect(studioEntry).toBeTruthy();

    const code: string[] = [];
    const pending: Promise<void>[] = [];
    page.on("response", (response) => {
      const type = response.request().resourceType();
      if (type !== "script" && type !== "stylesheet") return;
      pending.push(
        response.text().then(
          (text) => void code.push(text),
          () => undefined,
        ),
      );
    });

    await page.goto("/workspace");
    await expect(
      page.getByRole("heading", { name: "Sign in to Emotiona Studio" }),
    ).toBeVisible();
    await expect(page.getByLabel("Username")).toBeVisible();
    await expect(page).toHaveURL(/\/workspace$/u);
    await Promise.all(pending);
    expect(code.length).toBeGreaterThan(0);
    for (const text of code) {
      expect(text).not.toContain("Explore Solar Ridge");
      expect(text).not.toContain("Create your game");
    }

    const entry = await page.request.get(`/${studioEntry}`);
    expect(entry.status()).toBe(404);

    await signIn(page, "studio-member", "test");
    await expect(page).toHaveURL(/\/workspace$/u);
    await expect(welcome(page)).toBeVisible();
  });
});
