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

test("renders Sign-in Feature Showcase responsively across phone and desktop widths without clipping or overflow", async ({
  page,
  isMobile,
}) => {
  const sizes = isMobile
    ? [
        { width: 320, height: 640 },
        { width: 390, height: 844 },
      ]
    : [
        { width: 1280, height: 800 },
        { width: 1440, height: 900 },
      ];

  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto("/sign-in");

    await expect(
      page.locator('.showcase-frame[data-surface="sign-in"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Start tour here/i }),
    ).toHaveCount(0);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    if (size.width <= 760) {
      const [panelTop, deckTop] = await Promise.all([
        page
          .locator(".sign-in-panel")
          .evaluate((el) => el.getBoundingClientRect().top),
        page
          .locator(".showcase-deck-column")
          .evaluate((el) => el.getBoundingClientRect().top),
      ]);
      expect(panelTop).toBeLessThan(deckTop);
    }

    const tabs = page.locator(".showcase-stage-tab");
    await expect(tabs).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      await tabs.nth(i).click();
      const activeCard = page.locator(`.showcase-card[data-index="${i}"]`);
      await expect(activeCard).toHaveAttribute("data-pos", "0");
      const metrics = await activeCard.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight);
    }
  }
});

test("hands off active slide and elapsed progress from Sign-in to Welcome and clears handoff storage", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/sign-in");

  // Select Slide 03 (Genetic) and let progress run briefly while typing credentials.
  await page.getByRole("tab", { name: /Genetic/i }).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(800);

  await signIn(page, "studio-member", "test");
  await expect(welcome(page)).toBeVisible();

  // Welcome opens on the exact saved slide with negative animationDelay and handoff already cleared.
  const geneticTab = page.getByRole("tab", { name: /Genetic/i });
  await expect(geneticTab).toHaveAttribute("aria-selected", "true");
  const delay = await geneticTab
    .locator(".showcase-tab-fill")
    .evaluate((el) => (el as HTMLElement).style.animationDelay);
  expect(delay).toMatch(/^-\d+ms$/u);

  const leftover = await page.evaluate(() =>
    sessionStorage.getItem("emotiona:showcase:handoff"),
  );
  expect(leftover).toBeNull();
});

test("does not replay a stale handoff on Welcome after a deep-link sign-in", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/sign-in?next=%2F%3Fstudio-preview%3Dgame");
  await page.getByRole("tab", { name: /Generate/i }).click();
  await signIn(page, "studio-member", "test");
  await expect(page).toHaveURL(/\/\?studio-preview=game$/u);

  const stored = await page.evaluate(() =>
    sessionStorage.getItem("emotiona:showcase:handoff"),
  );
  expect(stored).toBeNull();

  await page.goto("/");
  await expect(welcome(page)).toBeVisible();
  await expect(page.getByRole("tab", { name: /Reels/i })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test.describe("release server", () => {
  const staticDir = process.env.EMOTIONA_E2E_STATIC_DIR ?? "";
  const apiPort = Number(process.env.EMOTIONA_E2E_API_PORT ?? 44178);
  test.use({ baseURL: `http://127.0.0.1:${apiPort}` });

  test("shows only sign-in to signed-out visitors and keeps Studio chunks out of sign-in.html manifest closure", async ({
    page,
  }) => {
    interface ManifestChunk {
      file: string;
      imports?: string[];
      css?: string[];
      assets?: string[];
      dynamicImports?: string[];
    }
    const manifest = JSON.parse(
      readFileSync(join(staticDir, ".vite", "manifest.json"), "utf8"),
    ) as Record<string, ManifestChunk>;
    const studioEntry = manifest["index.html"]?.file;
    expect(studioEntry).toBeTruthy();

    // Walk sign-in.html's static import closure identically to crates/emotiona-api/src/site.rs.
    const signInEntry = manifest["sign-in.html"];
    expect(signInEntry).toBeTruthy();
    const visitedKeys = new Set<string>(["sign-in.html"]);
    const queue: string[] = ["sign-in.html"];
    const publicFiles = new Set<string>();
    while (queue.length > 0) {
      const key = queue.pop()!;
      const chunk = manifest[key];
      expect(chunk).toBeTruthy();
      publicFiles.add(chunk!.file);
      for (const cssFile of chunk!.css ?? []) publicFiles.add(cssFile);
      for (const assetFile of chunk!.assets ?? []) publicFiles.add(assetFile);
      for (const imp of chunk!.imports ?? []) {
        if (!visitedKeys.has(imp)) {
          visitedKeys.add(imp);
          queue.push(imp);
        }
      }
    }

    expect(publicFiles.has(studioEntry!)).toBe(false);
    const forbiddenKeyPattern =
      /(?:^|\/)src\/(?:accounts|analysis|editor|export|fit|games|generation|model|optimize|runs|stage-kit|studio|tour)(?:\/|$)/u;
    for (const key of visitedKeys) {
      expect(key).not.toMatch(forbiddenKeyPattern);
    }

    // Private text from Welcome, the editors, the tour and the service clients.
    const forbiddenMarkers = [
      "Design a reel game, balance its payouts",
      "Paytable and win rules",
      "Paytable progression issues",
      "Welcome to the Studio guided tour",
      "Orchard Free Spins",
      "/api/generation",
    ];
    for (const relFile of publicFiles) {
      if (!relFile.endsWith(".js") && !relFile.endsWith(".css")) continue;
      const body = readFileSync(join(staticDir, relFile), "utf8");
      for (const marker of forbiddenMarkers) {
        expect(body, `${relFile} leaked ${marker}`).not.toContain(marker);
      }
    }

    // A marker that no private chunk holds proves nothing, so fail when one goes
    // stale.
    const privateKeys = new Set<string>(["index.html"]);
    for (const key of privateKeys) {
      const chunk = manifest[key]!;
      for (const next of chunk.imports ?? []) privateKeys.add(next);
      for (const next of chunk.dynamicImports ?? []) privateKeys.add(next);
    }
    const privateCode = [...privateKeys]
      .map((key) => manifest[key]!.file)
      .filter((file) => !publicFiles.has(file))
      .map((file) => readFileSync(join(staticDir, file), "utf8"));
    for (const marker of forbiddenMarkers) {
      expect(
        privateCode.some((body) => body.includes(marker)),
        `no private chunk holds ${marker}`,
      ).toBe(true);
    }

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
      for (const marker of forbiddenMarkers) {
        expect(text).not.toContain(marker);
      }
    }

    const entry = await page.request.get(`/${studioEntry}`);
    expect(entry.status()).toBe(404);

    await signIn(page, "studio-member", "test");
    await expect(page).toHaveURL(/\/workspace$/u);
    await expect(welcome(page)).toBeVisible();
  });
});
