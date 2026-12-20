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

test("renders the sign-in form and carousel across phone and desktop widths with pause, keyboard and reduced motion", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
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

    const panel = page.locator(".sign-in-panel");
    const carousel = page.locator(".sign-in-carousel");
    await expect(panel).toBeVisible();
    await expect(carousel).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Start tour here/i }),
    ).toHaveCount(0);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    if (size.width <= 640) {
      const [panelBox, carouselTop] = await Promise.all([
        panel.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom };
        }),
        carousel.evaluate((el) => el.getBoundingClientRect().top),
      ]);
      expect(panelBox.top).toBeLessThan(carouselTop);
      if (size.width === 390 && size.height === 844) {
        expect(panelBox.bottom).toBeLessThanOrEqual(size.height);
      }
    }

    const tabs = carousel.getByRole("tab");
    await expect(tabs).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
      const activeSlide = carousel.locator(`.car-slide[data-slide="${i}"]`);
      await expect(activeSlide).toHaveClass(/\bon\b/u);
    }
  }

  // Keyboard navigation, pause and auto-advance on the active viewport.
  await page.setViewportSize(
    isMobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  );
  await page.goto("/sign-in");
  await page.mouse.move(0, 0);

  const carousel = page.locator(".sign-in-carousel");
  const panel = carousel.getByRole("tabpanel");
  await expect(panel).toContainText("Reels, paylines & features");
  await expect(panel).toContainText("Live payout targets", { timeout: 8000 });

  const pauseButton = carousel.getByRole("button", { name: "Pause carousel" });
  await pauseButton.click();
  await expect(carousel).toHaveAttribute("data-stopped", "true");
  await expect(
    carousel.getByRole("button", { name: "Play carousel" }),
  ).toBeVisible();

  const targetsTab = carousel.getByRole("tab", { name: /Targets/i });
  await targetsTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(carousel.getByRole("tab", { name: /Genetic/i })).toBeFocused();
  await expect(panel).toContainText("Genetic math search");

  // Reduced motion rests on slide 1 with nothing moving.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/sign-in");
  await expect(carousel).toHaveAttribute("data-stopped", "true");
  await expect(panel).toContainText("Reels, paylines & features");
  const runningAnimations = await carousel.evaluate(
    (el) =>
      el
        .getAnimations({ subtree: true })
        .filter((anim) => anim.playState === "running").length,
  );
  expect(runningAnimations).toBe(0);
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
