import { expect, test } from "@playwright/test";
import type { Request } from "@playwright/test";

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

test("opens the running build's compact changelog from both signed-in views", async ({
  page,
  baseURL,
}, testInfo) => {
  let served = snapshot;
  let servedKind = "preview";
  await page.route(`${baseURL}/`, async (route) => {
    const response = await route.fetch();
    const stamp = `<script id="emotiona-release-history" type="application/json" data-build-kind="${servedKind}">${JSON.stringify(served).replaceAll("<", "\\u003c")}</script>`;
    const body = (await response.text()).replace("</head>", `${stamp}</head>`);
    await route.fulfill({ response, body });
  });

  await page.goto("/");
  const trigger = page.getByRole("button", {
    name: "Preview v0.18.1 changelog",
  });
  await expect(trigger).toHaveText("Preview v0.18.1");
  await expect(trigger).toBeInViewport();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: /Welcome to Emotiona Studio/ }),
  ).toBeVisible();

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
      `https://github.com/octadecimal/emotiona/commit/${sha}`,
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
      "https://github.com/octadecimal/emotiona/pull/46",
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

  await page.getByRole("button", { name: /Explore Solar Ridge/i }).click();
  await expect(
    page.getByRole("heading", { name: "Solar Ridge" }),
  ).toBeVisible();
  await expect(trigger).toBeInViewport();
  await expect(page.getByRole("button", { name: "Welcome" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "New game" })).toBeInViewport();
  await trigger.click();
  await expect(
    page.getByRole("dialog").getByText("New deployment"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /v0\.18\.0 .* 2 commits/i }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(trigger).toBeFocused();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "v0.19.0 changelog", exact: true }),
  ).toHaveText("v0.19.0");
});
