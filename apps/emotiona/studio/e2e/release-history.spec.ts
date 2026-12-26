import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";
import { clickStudioHome, openAccountMenu } from "./studio-panels";

const sha = "1".repeat(40);
const longSubject = `Preserve the complete release subject ${"on small screens ".repeat(8)}during zoom`;
const snapshot = {
  runtimeDigest: "a".repeat(64),
  entries: [
    {
      sha,
      version: "0.18.1",
      date: "2026-12-14",
      summary: "docs: Record the benchmarks <from Studio>",
      subjects: ["docs: Record the benchmarks <from Studio>"],
    },
    {
      sha: "2".repeat(40),
      version: "0.18.0",
      date: "2026-12-14",
      summary: "feat(replay)!: Check, export and replay runs",
      pr: 46,
      subjects: ["feat: Check and export runs", "docs: Record replay rules"],
    },
    {
      sha: "3".repeat(40),
      version: "0.17.0",
      date: "2026-12-13",
      summary: `feat: ${longSubject}`,
      pr: 38,
      subjects: Array.from(
        { length: 13 },
        (_, index) => `fix: Original change ${index + 1}`,
      ),
    },
  ],
};

async function expectCompactAccountRow(page: Page) {
  const header = page.getByRole("banner").locator(".header-content");
  expect(await header.ariaSnapshot()).toContain("Emotiona");
  const logo = await header.locator(".brand img").boundingBox();
  const bounds = await header.boundingBox();
  const account = header.getByRole("navigation", { name: "Account" });
  const version = account.getByRole("button", { name: /changelog/ });
  await expect(version).toBeInViewport({ ratio: 1 });
  await expect(
    account.getByRole("button", { name: "Accounts", exact: true }),
  ).toBeVisible();
  const signOut = await account
    .getByRole("button", { name: "Sign out" })
    .boundingBox();
  if (!logo || !bounds || !signOut)
    throw new Error(
      "Expected a visible logo and Sign out in the Studio header",
    );
  if ((page.viewportSize()?.width ?? Infinity) <= 320) {
    expect(logo.width).toBeCloseTo(27, 2);
  }
  expect(signOut.x + signOut.width).toBeCloseTo(bounds.x + bounds.width, 0);

  for (const control of await account.getByRole("button").all()) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const button = await control.boundingBox();
    if (!button) throw new Error("Expected a visible account control");
    // Mobile emulation can introduce floating-point noise in the rectangle.
    expect(Number(button.width.toFixed(2))).toBeGreaterThanOrEqual(44);
    expect(Number(button.height.toFixed(2))).toBeGreaterThanOrEqual(44);
    expect(button.y + button.height / 2).toBeCloseTo(
      logo.y + logo.height / 2,
      0,
    );
    expect(button.x).toBeGreaterThan(logo.x + logo.width);
  }
}

test("opens Development build information and restores focus on Escape", async ({
  page,
}) => {
  await page.goto("/");
  const development = page.getByRole("button", {
    name: "Development",
    exact: true,
  });
  const details = page.getByRole("dialog", { name: "Development build" });
  await development.click();
  await expect(details).toContainText("This copy was built from source");
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(development).toBeFocused();
});

test("opens the running build's compact changelog from both signed-in views", async ({
  page,
  baseURL,
}, testInfo) => {
  let served = snapshot;
  let servedKind = "preview";
  await page.route(
    (url) =>
      url.origin === baseURL &&
      (url.pathname === "/" || url.pathname === "/studio/1"),
    async (route) => {
      const response = await route.fetch();
      const stamp = `<script id="emotiona-release-history" type="application/json" data-build-kind="${servedKind}">${JSON.stringify(served).replaceAll("<", "\\u003c")}</script>`;
      const body = (await response.text()).replace(
        "</head>",
        `${stamp}</head>`,
      );
      await route.fulfill({ response, body });
    },
  );

  const narrow = testInfo.project.name === "narrow-phone";
  if (narrow) {
    // Use the root account on the narrowest viewport to fit every control.
    await page.context().clearCookies();
    await page.goto("/sign-in");
    await page.getByLabel("Username").fill("studio-root");
    await page.getByLabel("Password").fill("test");
    await page.getByRole("button", { name: "Sign in" }).click();
  } else {
    await page.goto("/");
  }
  const account = page.getByRole("navigation", {
    name: "Account",
    exact: true,
  });
  const trigger = account.getByRole("button", {
    name: "Preview v0.18.1 changelog",
    exact: true,
  });
  await expect(trigger).toHaveText("Preview v0.18.1");
  await expect(trigger).toBeInViewport();
  await expect(
    account.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  if (narrow) await expectCompactAccountRow(page);
  await expect(
    page
      .getByRole("region", { name: "Saved games" })
      .getByText("Loading saved games…", { exact: true }),
  ).toHaveCount(0);

  // Advance the response a new document would see while the current tab is open.
  servedKind = "release";
  served = {
    ...snapshot,
    entries: [
      {
        sha: "4".repeat(40),
        version: "0.19.0",
        date: "2026-12-14",
        summary: "New deployment",
        subjects: ["New deployment"],
      },
      ...snapshot.entries,
    ],
  };
  const newRequests: string[] = [];
  const recordRequest = (request: Request) => {
    if (
      ["document", "script", "fetch", "xhr"].includes(request.resourceType())
    ) {
      newRequests.push(request.url());
    }
  };
  page.on("request", recordRequest);
  try {
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Changelog" });
    const history = dialog.getByRole("region", { name: "Release history" });
    const dates = history.getByRole("heading");
    await expect(dates).toHaveText(["Dec 14, 2026", "Dec 13, 2026"]);
    await expect(
      history.getByText("Record the benchmarks <from Studio>"),
    ).toBeVisible();
    await expect(history.getByText("New deployment")).toHaveCount(0);
    await expect(
      history.getByRole("link", { name: "Commit for v0.18.1" }),
    ).toHaveAttribute(
      "href",
      `https://github.com/octadecimal/slotbench/commit/${sha}`,
    );
    const two = history.getByRole("button", {
      name: /v0\.18\.0 Check, export and replay runs 2 commits/i,
    });
    const thirteen = history.getByRole("button", {
      name: /v0\.17\.0.*13 commits/i,
    });
    const pr = history.getByRole("link", { name: "Pull request #46" });
    await expect(history.getByRole("button")).toHaveCount(2);
    await expect(two).toHaveAttribute("aria-expanded", "false");
    await expect(thirteen).toHaveAttribute("aria-expanded", "false");
    await two.press("Space");
    await expect(two).toHaveAttribute("aria-expanded", "true");
    await expect(
      history
        .getByRole("list", { name: "Commits in v0.18.0" })
        .getByRole("listitem"),
    ).toHaveText(["Check and export runs", "Record replay rules"]);
    await expect(pr).toHaveAttribute(
      "href",
      "https://github.com/octadecimal/slotbench/pull/46",
    );
    await page.keyboard.press("Tab");
    await expect(pr).toBeFocused();
    await thirteen.press("Enter");
    await expect(two).toHaveAttribute("aria-expanded", "true");
    const subjectList = history.getByRole("list", {
      name: "Commits in v0.17.0",
    });
    const commits = subjectList.getByRole("listitem");
    await expect(commits).toHaveCount(13);
    await expect(commits.last()).toHaveText("Original change 13");

    if (testInfo.project.name === "desktop") {
      // Use the layout viewport that a 200% zoom gives an 800px-wide window.
      await page.setViewportSize({ width: 400, height: 450 });
    }
    await expect(history.getByText(longSubject)).toBeVisible();
    expect(
      await history.evaluate(
        (region) => region.scrollWidth - region.clientWidth,
      ),
    ).toBe(0);
    await subjectList.press("End");
    await expect(commits.last()).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(newRequests).toEqual([]);
  } finally {
    page.off("request", recordRequest);
  }

  // Also verify opening the changelog from the 1.x workspace Account menu / phone More sheet.
  if (!narrow) {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Payout mix", exact: true }),
  ).toBeVisible();
  const accountMenu = await openAccountMenu(page);
  const workspaceTrigger = accountMenu.getByRole("button", {
    name: "Preview v0.18.1 changelog",
    exact: true,
  });
  await workspaceTrigger.scrollIntoViewIfNeeded();
  await expect(workspaceTrigger).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await workspaceTrigger.click();
  const workspaceChangelog = page.getByRole("dialog", {
    name: "Changelog",
    exact: true,
  });
  await expect(workspaceChangelog.getByText("New deployment")).toHaveCount(0);
  await expect(
    workspaceChangelog.getByRole("button", { name: /v0\.18\.0 .* 2 commits/i }),
  ).toHaveAttribute("aria-expanded", "false");
  await workspaceChangelog
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(workspaceTrigger).toBeFocused();
  await page.keyboard.press("Escape");

  await clickStudioHome(page);
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    account.getByRole("button", { name: "v0.19.0 changelog", exact: true }),
  ).toHaveText("v0.19.0");
  if (narrow) await expectCompactAccountRow(page);
});

test("defers a mandatory update until Welcome and verifies each explicit refresh", async ({
  page,
  baseURL,
}) => {
  const originalPath = "/studio/1?recovery=game+draft&mode=demo#run";
  const running = { ...snapshot, entries: snapshot.entries.slice(2) };
  const activated = {
    runtimeDigest: "b".repeat(64),
    entries: [
      snapshot.entries[0]!,
      snapshot.entries[1]!,
      {
        sha: "5".repeat(40),
        version: "0.17.1",
        date: "2026-12-13",
        summary: "docs: Explain setup",
        subjects: ["Explain setup"],
      },
      ...running.entries,
    ],
  };
  let documentStamp = running;
  let feed = running;
  const documentRequests: URL[] = [];
  await page.route(
    (url) =>
      url.origin === baseURL &&
      (url.pathname === "/" || url.pathname === "/studio/1"),
    async (route) => {
      documentRequests.push(new URL(route.request().url()));
      const response = await route.fetch();
      const stamp = `<script id="emotiona-release-history" type="application/json" data-build-kind="release">${JSON.stringify(documentStamp).replaceAll("<", "\\u003c")}</script>`;
      await route.fulfill({
        response,
        body: (await response.text()).replace("</head>", `${stamp}</head>`),
      });
    },
  );
  await page.route("**/api/changelog", (route) =>
    route.fulfill({ json: feed }),
  );

  const initialCheck = page.waitForResponse("**/api/changelog");
  await page.goto(originalPath);
  await initialCheck;
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Payout mix", exact: true }),
  ).toBeVisible();
  feed = activated;
  const updateCheck = page.waitForResponse("**/api/changelog");
  await page.evaluate(() =>
    new Promise((resolve) => setTimeout(resolve, 50)).then(() => {
      window.dispatchEvent(new Event("online"));
    }),
  );
  await updateCheck;
  await expect(page.getByText(/after returning to Studio home/)).toBeVisible();
  const update = page.getByRole("alertdialog", { name: "Update available" });
  await expect(update).toHaveCount(0);
  await clickStudioHome(page);
  const versions = update.locator(".release-row-version");
  await expect(versions).toHaveText(["v0.18.1", "v0.18.0", "v0.17.1"]);

  const refresh = update.getByRole("button", { name: "Refresh Emotiona" });
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeInViewport();
  const history = update.getByRole("region", { name: "Release history" });
  await page.keyboard.press("Tab");
  await expect(history).toBeFocused();
  const disclosure = history.getByRole("button", {
    name: /v0\.18\.0 .* 2 commits/,
  });
  await disclosure.press("Space");
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await page.mouse.click(1, 1);
  await expect(update).toBeVisible();
  expect(documentRequests).toHaveLength(1);

  await refresh.click();
  await expect(update.getByRole("status")).toContainText(
    /did not load the checked release/,
  );
  expect(documentRequests).toHaveLength(2);
  expect(documentRequests[1]?.searchParams.has("_emotiona_refresh")).toBe(true);
  await expect(page).toHaveURL(new URL(originalPath, baseURL).href);

  documentStamp = activated;
  await refresh.click();
  await expect(
    page
      .getByRole("navigation", { name: "Account", exact: true })
      .getByRole("button", { name: "v0.18.1 changelog", exact: true }),
  ).toBeVisible();
  await expect(update).toHaveCount(0);
  await expect(page).toHaveURL(new URL(originalPath, baseURL).href);
  expect(documentRequests).toHaveLength(3);
});
