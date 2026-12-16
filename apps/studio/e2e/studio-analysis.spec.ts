import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";

test.use({ storageState: { cookies: [], origins: [] } });

async function createRun(page: Page, owner: string, cap: string) {
  const id = randomBytes(16).toString("hex");
  const url = `/api/generation/jobs/${id}`;
  const created = await page.request.post("/api/generation/jobs", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft: {
        version: 1,
        evaluatorVersion: 1,
        streamVersion: 1,
        id: "analysis-demo",
        modeId: "base",
        modes: [
          {
            id: "base",
            symbols: ["A", "B"],
            strips: [["A", "B", "B", "B"], ["A"], ["A"], ["A"], ["A"]],
            lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
            awards: [
              { symbolId: "A", count: 5, amount: ["6"], quantize: "exact" },
            ],
          },
        ],
      },
      plan: {
        cap,
        exacts: [
          { payout: cap, probability: { numerator: "1", denominator: "1" } },
        ],
        ranges: [],
      },
      settings: {
        seedPrefix: Array<number>(24).fill(0),
        seedBudget: 64,
        evidenceSeeds: 0,
        enumerationLimit: 4,
        maxRetained: 64,
      },
    },
  });
  expect(created.status()).toBe(202);
  await expect
    .poll(async () => (await page.request.get(`${url}/result`)).status())
    .toBe(200);
  const artifactDigest = async (kind: "input" | "result") => {
    const response = await page.request.get(`${url}/${kind}`);
    expect(response.ok()).toBeTruthy();
    const hash = /^"([a-f0-9]{64})"$/u.exec(
      response.headers()["etag"] ?? "",
    )?.[1];
    if (!hash) throw new Error("Expected a strong artifact ETag.");
    return hash;
  };
  const [inputDigest, resultDigest] = await Promise.all([
    artifactDigest("input"),
    artifactDigest("result"),
  ]);
  return { id, inputDigest, resultDigest };
}

test("analyzes a real targeted run and preserves its inspector across widths", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  const run = await createRun(page, owner, "4000000");
  const secondRun = await createRun(page, owner, "2000000");
  const repeat = await createRun(page, owner, "4000000");
  // Seed the browser's saved-result reference as if this completed job had
  // been discovered earlier. The production picker authenticates both artifacts.
  await page.evaluate(
    ({ owner, runs }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs, selected: null }),
      );
    },
    { owner, runs: [run, secondRun, repeat] },
  );
  await page.reload();
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  const stages = page.getByRole("navigation", { name: "Studio stages" });
  await stages.getByRole("button", { name: "Analyze" }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a generation result" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open Generate" }).click();
  const saved = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", { name: `Result ${run.id.slice(0, 8)}` });
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const started = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/generation/jobs" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Start search" }).click();
  const submission = await started;
  expect(submission.status(), await submission.text()).toBe(202);
  const active: unknown = await submission.json();
  expect(active).toMatchObject({ id: expect.any(String), state: "queued" });
  expect(active).not.toMatchObject({ id: run.id });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await stages.getByRole("button", { name: "Analyze" }).click();

  const navigation = page.getByRole("navigation", { name: "Analysis views" });
  await expect(navigation).toHaveCount(1);
  await expect(
    navigation.getByRole("button", { name: "Sessions" }),
  ).toBeDisabled();
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(analyze.getByText("400%", { exact: true })).toBeVisible();
  await expect(analyze.getByText(run.id, { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Exact enumeration of 4 possibilities/u),
  ).toBeVisible();
  await page.getByText("Round statistics and limits", { exact: true }).click();
  await expect(page.getByText("6×", { exact: true })).toBeVisible();
  await navigation.getByRole("button", { name: "Distribution" }).click();
  await page.getByRole("button", { name: "Payout range 1–5×" }).click();
  await page.getByRole("button", { name: "Inspect 4× return" }).click();
  const inspector = page.getByRole("complementary", {
    name: "Range inspector",
  });
  await expect(inspector).toContainText("4× per paid round");
  await expect(inspector.getByText("25%", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Variance share", exact: true })
    .click();
  await expect(inspector.getByText("75%", { exact: true })).toBeVisible();

  const first = page.viewportSize();
  if (!first) throw new Error("Expected an explicit test viewport.");
  const second =
    first.width === 320
      ? { width: 1400, height: 900 }
      : { width: 320, height: 640 };
  for (const viewport of [second, first]) {
    await page.setViewportSize(viewport);
    await expect(navigation).toHaveCount(1);
    await expect(inspector).toContainText("4× per paid round");
    const exact = page
      .getByRole("group", { name: "Exact returns in 1–5×" })
      .getByRole("button", { name: "Inspect 4× return" });
    await expect(exact).toHaveAttribute("aria-pressed", "true");
    await expect(exact).toHaveAccessibleDescription(
      /Natural Variance share,\s*75%.*Planned.*Final/u,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
  }
  await navigation.getByRole("button", { name: "Overview" }).click();
  await expect(inspector).toContainText("4× per paid round");

  await navigation.getByRole("button", { name: "Compare Runs" }).click();
  const comparison = page.getByRole("region", { name: "Compare Runs" });
  await comparison.getByLabel("Other run").selectOption(repeat.id);
  await comparison
    .getByRole("button", { name: "Compare selected runs" })
    .click();
  await expect(
    comparison.getByText(
      "Payout units, execution versions and limit policy align.",
    ),
  ).toBeVisible();
  await expect(
    comparison.getByRole("row", { name: /Natural RTP/u }),
  ).toContainText("+0 pp");
  await comparison.getByLabel("Other run").selectOption(secondRun.id);
  await comparison
    .getByRole("button", { name: "Compare selected runs" })
    .click();
  await expect(
    comparison.getByText("Configured payout caps differ."),
  ).toBeVisible();
  await expect(
    comparison.getByRole("row", { name: /Natural RTP/u }),
  ).not.toContainText(" pp");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(first.width);

  await stages.getByRole("button", { name: "Generate" }).click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const replacement = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", { name: `Result ${secondRun.id.slice(0, 8)}` });
  await replacement.click();
  await expect(replacement).toHaveAttribute("aria-pressed", "true");
  await stages.getByRole("button", { name: "Analyze" }).click();
  await expect(analyze.getByText("200%", { exact: true })).toBeVisible();
  await expect(analyze.getByText(secondRun.id, { exact: true })).toBeVisible();
  await expect(inspector).toContainText("0× per paid round");
});
