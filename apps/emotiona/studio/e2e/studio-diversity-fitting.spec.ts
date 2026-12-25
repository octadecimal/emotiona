import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isPhoneViewport, openStage } from "./studio-panels";

const jobs = "/api/generation/jobs";
test.use({ storageState: { cookies: [], origins: [] } });

async function request(page: Page, path: string, body?: object) {
  const response =
    body === undefined
      ? await page.request.get(path)
      : await page.request.post(path, {
          data: body,
          headers: { Origin: new URL(page.url()).origin },
        });
  const data: unknown = await response.json();
  return { status: response.status(), data, etag: response.headers()["etag"] };
}

async function artifacts(page: Page, id: string) {
  const [input, result] = await Promise.all([
    request(page, `${jobs}/${id}/input`),
    request(page, `${jobs}/${id}/result`),
  ]);
  expect(input.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  expect(result.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  return {
    id,
    inputDigest: input.etag?.slice(1, -1),
    resultDigest: result.etag?.slice(1, -1),
  };
}

test("fits losing-grid diversity without moving payout mass", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(60_000);
  const owner =
    info.project.name === "desktop" ? "diversity-desktop" : "diversity-phone";
  const id = randomBytes(16).toString("hex");
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  const draft: unknown = JSON.parse(
    await readFile(
      "../../../libs/emotiona/contract/tests/fixtures/seeded-lines-v1.json",
      "utf8",
    ),
  );
  const expectedWeights = ["0", "2000000", "5000000", "7000000"].map(
    (payout, index) => ({
      payout,
      probability: {
        numerator: "1",
        denominator: index === 0 || index === 3 ? "6" : "3",
      },
    }),
  );
  const submitted = await request(page, jobs, {
    version: 1,
    driver: "lines-generation-v1",
    owner,
    id,
    draft,
    plan: { cap: "7000000", exacts: expectedWeights, ranges: [] },
    settings: {
      seedPrefix: Array<number>(24).fill(0),
      seedBudget: 120,
      evidenceSeeds: 0,
      enumerationLimit: 72,
      maxRetained: 120,
    },
  });
  expect(submitted.status, JSON.stringify(submitted.data)).toBe(202);
  await expect
    .poll(() => request(page, `${jobs}/${id}`), { timeout: 20_000 })
    .toMatchObject({ status: 200, data: { state: "succeeded" } });
  const source = await artifacts(page, id);
  const comparisonPath = `${jobs}/${id}/diversity`;
  const sourceBinding = {
    owner,
    inputDigest: source.inputDigest,
    resultDigest: source.resultDigest,
    payout: "0",
  };
  for (const digest of ["inputDigest", "resultDigest"]) {
    expect(
      await request(page, comparisonPath, {
        ...sourceBinding,
        [digest]: "0".repeat(64),
      }),
    ).toMatchObject({ status: 404 });
  }
  const guest = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await guest.goto("/");
    await guest.getByLabel("Username").fill("studio-guest");
    await guest.getByLabel("Password").fill("test");
    await guest.getByRole("button", { name: "Sign in" }).click();
    await expect(
      guest.getByRole("heading", { name: "Your games", exact: true }),
    ).toBeVisible();
    expect(await request(guest, comparisonPath, sourceBinding)).toMatchObject({
      status: 409,
    });
    expect(
      await request(guest, comparisonPath, {
        ...sourceBinding,
        owner: "studio-guest",
      }),
    ).toMatchObject({ status: 404 });
  } finally {
    await guest.close();
  }
  await page.evaluate(
    ({ owner, source }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ selected: source.id, runs: [source] }),
      );
    },
    { owner, source },
  );
  await page.reload();
  await page.getByRole("button", { name: /Quick start/u }).click();
  await openStage(page, "Generate");
  const sourceBtn = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${source.id}"] button`)
    .first();
  await sourceBtn.click();
  await expect(sourceBtn).toHaveAttribute("aria-pressed", "true");
  const weightsTab = page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Weights" });
  if (isPhoneViewport(page)) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await weightsTab.click();
  const inspector = page.getByRole("region", {
    name: "Payout weight inspector",
  });
  await inspector.getByRole("button", { name: "0× payout" }).click();
  await inspector
    .getByRole("button", { name: "Compare with natural rounds" })
    .click();
  const composition = inspector.getByRole("region", {
    name: "Natural composition",
  });
  await expect(
    composition.getByText(
      /matching rounds from 1024 independent natural draws/u,
    ),
  ).toBeVisible();
  await expect(
    composition.getByText(/repeat the same experience/u),
  ).toBeVisible();
  await expect(
    composition
      .getByText(/Residual/u)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  const experience = composition.getByRole("combobox", {
    name: "Experience",
    exact: true,
  });
  expect(await experience.locator("option").count()).toBeGreaterThan(2);
  for (const index of [1, 2]) {
    await experience.selectOption({ index });
    await composition.getByLabel("Minimum conditional share (%)").fill("60");
    await composition.getByRole("button", { name: "Set minimum" }).click();
  }
  await composition.getByRole("button", { name: "Preview fit" }).click();
  await expect(composition.getByRole("alert")).toContainText(
    "Mandatory experience minima compete",
  );
  await expect(
    composition.getByRole("button", { name: "Save fit as new result" }),
  ).toBeDisabled();
  const remove = composition.getByRole("button", { name: /Remove minimum/u });
  await remove.first().click();
  await remove.first().click();
  await composition
    .getByRole("combobox", { name: "Adjacent stacks on the opening grid" })
    .selectOption("0");
  await composition.getByRole("button", { name: "Preview fit" }).click();
  await expect(
    composition.getByText(/payout chance stays locked/u),
  ).toBeVisible();
  await expect(composition.getByText(/Fitted/u).first()).toBeVisible();
  await expect(composition.getByText(/weight transfers used/u)).toBeVisible();
  const response = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${jobs}/${id}/diversity`,
  );
  await composition
    .getByRole("button", { name: "Save fit as new result" })
    .click();
  const saved = await response;
  expect(saved.status(), await saved.text()).toBe(202);
  const { id: fitted } = (await saved.json()) as { id: string };
  await expect(inspector.getByText(/Natural fit saved/u)).toBeVisible();
  const fittedResult = await request(page, `${jobs}/${fitted}/result`);
  const preferences = (
    fittedResult.data as {
      diversityFits: Record<
        string,
        {
          preferences: {
            priorities: Record<string, number>;
            experienceMinima: Record<string, number>;
          };
        }
      >;
    }
  ).diversityFits["0"]?.preferences;
  if (!preferences) throw new Error("Expected canonical fitted preferences.");
  expect(preferences.priorities).not.toHaveProperty("stacks");
  expect(
    await request(page, comparisonPath, {
      ...sourceBinding,
      id: fitted,
      preferences,
    }),
  ).toMatchObject({ status: 202, data: { id: fitted } });
  expect(
    await request(page, comparisonPath, {
      ...sourceBinding,
      preferences: {
        ...preferences,
        experienceMinima: { ["f".repeat(64)]: 1 },
      },
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: expect.stringContaining("no retained seeds") } },
  });
  expect(fittedResult.data).toMatchObject({
    sourceJob: id,
    diversityFits: {
      "0": { preferences: { priorities: { "losing-grids": 1 } } },
    },
    pool: {
      assignedRtp: { numerator: "7", denominator: "2" },
      buckets: expectedWeights,
    },
  });
  expect((await request(page, `${jobs}/${id}/result`)).etag).toBe(
    `"${source.resultDigest}"`,
  );
  const { inputDigest, resultDigest } = await artifacts(page, fitted);
  expect(
    await request(page, `${jobs}/${fitted}/packages`, {
      id: randomBytes(16).toString("hex"),
      owner,
      kind: "verified",
      inputDigest,
      resultDigest,
    }),
  ).toMatchObject({
    status: 201,
  });
  const savedBinding = await artifacts(page, fitted);
  expect(
    await request(page, `${jobs}/${fitted}/diversity`, {
      ...savedBinding,
      owner,
      id: randomBytes(16).toString("hex"),
      payout: "0",
      preferences: {
        ...preferences,
        priorities: { ...preferences.priorities, stacks: 0 },
      },
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: expect.stringContaining("before saving") } },
  });
  const resetId = randomBytes(16).toString("hex");
  const reset = await request(page, `${jobs}/${fitted}/diversity`, {
    ...savedBinding,
    owner,
    id: resetId,
    payout: "0",
    reset: true,
  });
  expect(reset).toMatchObject({ status: 202, data: { id: resetId } });
  const resetResult = await request(page, `${jobs}/${resetId}/result`);
  expect(resetResult.data).toMatchObject({
    sourceJob: fitted,
    pool: {
      assignedRtp: { numerator: "7", denominator: "2" },
      buckets: expectedWeights,
    },
  });
  expect(resetResult.data).not.toHaveProperty("diversityFits");
  expect(
    await request(page, `${jobs}/${resetId}/diversity`, {
      ...(await artifacts(page, resetId)),
      owner,
      id: randomBytes(16).toString("hex"),
      payout: "0",
      reset: true,
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: "This payout has no saved fit." } },
  });

  const original = await request(page, `${jobs}/${id}/result`);
  type Bucket = {
    payout: string;
    outcomes: { ordinal: number; patternHash: string }[];
  };
  const buckets = (original.data as { pool: { buckets: Bucket[] } }).pool
    .buckets;
  const lossPattern = buckets.find(({ payout }) => payout === "0")?.outcomes[0]
    ?.patternHash;
  const prize = buckets.find(
    ({ outcomes }) =>
      new Set(outcomes.map(({ patternHash }) => patternHash)).size > 1,
  );
  const first = prize?.outcomes[0]?.patternHash;
  if (!lossPattern || !prize || !first)
    throw new Error(
      "Expected a losing pattern and a payout with competing patterns.",
    );

  const pinOnly = randomBytes(16).toString("hex");
  expect(
    await request(page, `${jobs}/${id}/refine-weights`, {
      ...sourceBinding,
      id: pinOnly,
      pins: { [lossPattern]: 10_000 },
    }),
  ).toMatchObject({ status: 202 });
  const allPinned = { ...(await artifacts(page, pinOnly)), owner, payout: "0" };
  // Read-only comparison carries no job ID.
  expect(
    await request(page, `${jobs}/${pinOnly}/diversity`, {
      owner,
      payout: allPinned.payout,
      inputDigest: allPinned.inputDigest,
      resultDigest: allPinned.resultDigest,
    }),
  ).toMatchObject({ status: 200, data: { fitBlock: "no-automatic-mass" } });
  expect(
    await request(page, `${jobs}/${pinOnly}/diversity`, {
      ...allPinned,
      id: randomBytes(16).toString("hex"),
      preferences,
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: expect.stringContaining("weight is pinned") } },
  });

  const fitPrize = randomBytes(16).toString("hex");
  expect(
    await request(page, comparisonPath, {
      ...sourceBinding,
      id: fitPrize,
      payout: prize.payout,
      preferences,
    }),
  ).toMatchObject({ status: 202 });
  const refit = randomBytes(16).toString("hex");
  expect(
    await request(page, `${jobs}/${fitPrize}/refine-weights`, {
      ...(await artifacts(page, fitPrize)),
      owner,
      id: refit,
      payout: prize.payout,
      pins: { [first]: 6000 },
    }),
  ).toMatchObject({ status: 202 });
  const updated = await request(page, `${jobs}/${refit}/result`);
  expect(updated.data).toMatchObject({
    weightPins: { [prize.payout]: { [first]: 6000 } },
    diversityFits: { [prize.payout]: { preferences } },
    pool: { buckets: expectedWeights },
  });
  const fittedBucket = (
    updated.data as {
      pool: {
        buckets: (Bucket & {
          seedShares?: Record<
            string,
            { numerator: string; denominator: string }
          >;
        })[];
      };
    }
  ).pool.buckets.find(({ payout }) => payout === prize.payout);
  const pinnedOutcomes = prize.outcomes.filter(
    ({ patternHash }) => patternHash === first,
  );
  for (const { ordinal } of pinnedOutcomes) {
    const weight = fittedBucket?.seedShares?.[ordinal];
    if (!weight)
      throw new Error("Expected an exact share for each pinned seed.");
    expect(5n * BigInt(pinnedOutcomes.length) * BigInt(weight.numerator)).toBe(
      3n * BigInt(weight.denominator),
    );
  }
});
