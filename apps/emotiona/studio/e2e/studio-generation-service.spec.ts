import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  closePhonePanelSheet,
  expectStageLoaded,
  isPhoneViewport,
  openStage,
  saveDraft,
  utilityPanel,
  openUtilityPanel,
} from "./studio-panels";

const jobs = "/api/generation/jobs";

test.use({ storageState: { cookies: [], origins: [] } });

async function request(page: Page, path: string, body?: object) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch(
        path,
        body === undefined
          ? undefined
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            },
      );
      const data: unknown = await response.json();
      return {
        status: response.status,
        data,
        etag: response.headers.get("etag"),
      };
    },
    { path, body },
  );
}

test("reviews live runs, replays a round and downloads eligible packages", async ({
  page,
}, testInfo) => {
  const owner =
    testInfo.project.name === "desktop" ? "export-desktop" : "export-phone";
  const id = randomBytes(16).toString("hex");
  const extended = randomBytes(16).toString("hex");
  const uncovered = randomBytes(16).toString("hex");
  const mismatch = randomBytes(16).toString("hex");
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  const draft = {
    version: 1,
    evaluatorVersion: 1,
    streamVersion: 1,
    id: "generation-demo",
    modeId: "base",
    modes: [
      {
        id: "base",
        symbols: ["A"],
        strips: [["A"], ["A"], ["A"], ["A"], ["A"]],
        lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
        awards: [{ symbolId: "A", count: 5, amount: ["2"], quantize: "exact" }],
      },
    ],
  };
  const settings = {
    seedPrefix: Array<number>(24).fill(0),
    seedBudget: 1,
    evidenceSeeds: 0,
    enumerationLimit: 1,
    maxRetained: 1,
  };
  const winningPayout = {
    payout: "2000000",
    probability: { numerator: "1", denominator: "1" },
  };
  const submission = {
    version: 1,
    driver: "lines-generation-v1",
    owner,
    id,
    draft,
    plan: {
      cap: "5000000",
      exacts: [
        {
          ...winningPayout,
          minima: { distinctSeeds: 2 },
        },
      ],
      ranges: [],
    },
    settings,
  };
  expect((await request(page, jobs, submission)).status).toBe(202);
  await page.reload();
  await expect
    .poll(() => request(page, `${jobs}/${id}`))
    .toMatchObject({
      status: 200,
      data: { state: "failed", cursor: 1, failure: "seed_budget" },
    });
  expect(await request(page, "/api/generation/history")).toMatchObject({
    status: 200,
    data: {
      runs: expect.arrayContaining([
        expect.objectContaining({ id, gameId: null }),
      ]),
    },
  });
  await expect(
    requestPackage(page, owner, id, "verified"),
  ).resolves.toMatchObject({
    status: 422,
  });
  const development = await requestPackage(page, owner, id, "development");
  expect(development).toMatchObject({
    status: 201,
    data: { kind: "development" },
  });
  expect(
    await request(page, `${jobs}/${id}/extend`, {
      owner,
      id: extended,
      seedBudget: 2,
      maxRetained: 2,
    }),
  ).toMatchObject({ status: 202, data: { cursor: 1 } });
  await expect
    .poll(() => request(page, `${jobs}/${extended}/result`))
    .toMatchObject({
      status: 200,
      data: {
        sourceJob: id,
        pool: {
          searched: 2,
          shortfalls: [],
          buckets: [{ outcomes: [{ ordinal: 0 }, { ordinal: 1 }] }],
        },
      },
    });
  expect(await request(page, `${jobs}/${extended}/trace/0`)).toMatchObject({
    status: 200,
  });
  expect(
    (
      await request(page, jobs, {
        ...submission,
        id: uncovered,
        draft: {
          ...draft,
          modes: draft.modes.map((mode) => ({
            ...mode,
            symbols: ["A", "B"],
            strips: [["A", "B"], ...mode.strips.slice(1)],
          })),
        },
        plan: {
          ...submission.plan,
          exacts: ["0", "2000000"].map((payout) => ({
            payout,
            probability: { numerator: "1", denominator: "2" },
          })),
        },
        settings: { ...settings, enumerationLimit: 2 },
      })
    ).status,
  ).toBe(202);
  expect(
    (
      await request(page, jobs, {
        ...submission,
        id: mismatch,
        plan: { ...submission.plan, exacts: [winningPayout] },
      })
    ).status,
  ).toBe(202);
  for (const run of [uncovered, mismatch]) {
    await expect
      .poll(async () => (await request(page, `${jobs}/${run}/result`)).status)
      .toBe(200);
  }
  changeRetainedPayout(mismatch);
  const runs = await Promise.all(
    [extended, id, uncovered, mismatch].map((run) => artifacts(page, run)),
  );
  const { inputDigest, resultDigest } = await artifacts(page, extended);
  const binding = { owner, inputDigest, resultDigest };
  const readiness = `${jobs}/${extended}/package-readiness`;
  expect(
    (
      await request(page, readiness, {
        ...binding,
        resultDigest: "0".repeat(64),
      })
    ).status,
  ).toBe(409);
  expect(
    await request(page, readiness, { ...binding, owner: "studio-guest" }),
  ).toMatchObject({
    status: 409,
    data: { error: { code: "job_owner_changed" } },
  });
  expect(
    (await request(page, `${jobs}/run-08/package-readiness`, binding)).status,
  ).toBe(400);
  await page.evaluate(
    ({ owner, extended, runs }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({
          selected: extended,
          runs,
        }),
      );
    },
    { owner, extended, runs },
  );
  await page.getByRole("button", { name: /Quick start/u }).click();
  await saveDraft(page);
  await openStage(page, "Generate");
  const extendedBtn = page
    .getByRole("region", { name: "Saved results" })
    .locator(`li[data-run-id="${extended}"] button`)
    .first();
  await extendedBtn.click();
  await expect(extendedBtn).toHaveAttribute("aria-pressed", "true");
  await openStage(page, "Export");
  await expect(page.getByRole("heading", { name: "Verified" })).toBeVisible();
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Checks" })).toBeVisible();
  const exportSettings = await openExportSettings(page);
  await expect(
    exportSettings.getByRole("radio", { name: "Development" }),
  ).toBeEnabled();
  await closePhonePanelSheet(page);
  await page
    .locator("summary")
    .filter({ hasText: "Exact payout mix" })
    .press("Enter");
  await expect(page.getByText(/100% of required probability/u)).toBeVisible();
  await closePhonePanelSheet(page);
  await page
    .getByRole("button", { name: "Package", exact: true })
    .press("Enter");
  await page
    .getByRole("group", { name: "Package files" })
    .getByRole("button", { name: /events\.ndjson/u })
    .click();
  await expect(page.locator(".studio-export-code")).toContainText(
    "round-completed",
  );
  await page.getByRole("button", { name: "Step through →" }).press("Enter");
  if (isPhoneViewport(page))
    await expect(page.getByRole("dialog")).toHaveCount(0);
  const position = page.getByRole("slider", { name: "Event position" });
  // The round opens on its first recorded grid.
  await expect(position).toHaveAttribute(
    "aria-valuetext",
    /: (Grid|Cells) revealed$/u,
  );
  await position.press("End");
  await expect(page.getByText(/Running total 2×/u)).toBeVisible();
  await position.press("ArrowLeft");
  await expect(
    page
      .getByRole("table", { name: "Revealed grid" })
      .getByText("Win", { exact: true }),
  ).toHaveCount(5);
  if (isPhoneViewport(page)) {
    await page.getByRole("button", { name: "Inspect event" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "Event inspector" })
        .locator(".studio-export-code"),
    ).toContainText('"id": "middle"');
    await expect(
      utilityPanel(page, "Event inspector")
        .getByText("Line", { exact: true })
        .locator(".."),
    ).toContainText("Middle");
    await closePhonePanelSheet(page);
  } else {
    await expect(page.locator(".studio-export-code")).toContainText(
      '"id": "middle"',
    );
    await expect(
      utilityPanel(page, "Event inspector")
        .getByText("Line", { exact: true })
        .locator(".."),
    ).toContainText("Middle");
  }

  const readyArchive = testInfo.outputPath("verified-core.tar");
  await page
    .getByRole("navigation", { name: "Export views" })
    .getByRole("button", { name: "Package", exact: true })
    .click();
  const readySettings = await openExportSettings(page);
  await readySettings.getByRole("checkbox", { name: "Math report" }).uncheck();
  await readySettings
    .getByRole("checkbox", { name: "Replay evidence" })
    .uncheck();
  const verified = await downloadInStudio(page, readyArchive);
  expect([...verified.keys()]).toEqual([
    "manifest.json",
    "definition.json",
    "targets.json",
    "pool.ndjson",
    "events.ndjson",
  ]);
  expect(manifest(verified)).toMatchObject({
    version: 2,
    kind: "verified",
    origin: { runId: extended },
    odds: {
      roundCount: 2,
      totalMass: { numerator: "1", denominator: "1" },
      rtp: { numerator: "2", denominator: "1" },
    },
  });
  expect(verified.get("events.ndjson")?.toString()).toContain(
    '"runningTotal":"2000000"',
  );

  await closePhonePanelSheet(page);
  const selector = page.getByLabel("Generation run");
  await selector.selectOption(id);
  await expect(page.getByRole("heading", { name: "Incomplete" })).toBeVisible();
  await expect(
    page.getByText("Development only. Distinct seeds fall short."),
  ).toBeVisible();
  const devSettings = await openExportSettings(page);
  await expect(
    devSettings.getByRole("radio", { name: "Verified" }),
  ).toBeDisabled();
  await closePhonePanelSheet(page);
  await page
    .locator("summary")
    .filter({ hasText: "Mandatory diversity" })
    .press("Enter");
  await expect(page.getByText(/1 of 2 required distinct seeds/u)).toBeVisible();
  await closePhonePanelSheet(page);
  const devOptions = await openExportSettings(page);
  await devOptions.getByRole("checkbox", { name: "Replay evidence" }).uncheck();
  const dev = await downloadInStudio(
    page,
    testInfo.outputPath("development-math.tar"),
  );
  expect(dev.has("math-report.json")).toBe(true);
  expect(dev.has("replay-evidence.json")).toBe(false);
  expect(manifest(dev)).toMatchObject({
    version: 3,
    kind: "development",
    seedShortfalls: [
      { lower: "2000000", upper: "2000000", actual: "1", required: "2" },
    ],
  });

  await closePhonePanelSheet(page);
  await selector.selectOption(uncovered);
  await expect(page.getByText("Both package types are blocked.")).toBeVisible();
  await expect(page.getByText(/\d+ uncovered payouts?/u)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Go to Generate" }),
  ).toBeEnabled();
  expect(
    (await requestPackage(page, owner, uncovered, "development")).status,
  ).toBe(422);

  await selector.selectOption(mismatch);
  await expect(
    page.getByRole("alert").filter({
      hasText: "Frozen result disagrees with deterministic replay.",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Verify and download" }),
  ).toHaveCount(0);
  expect(
    (await requestPackage(page, owner, mismatch, "development")).status,
  ).toBe(422);
  await selector.selectOption(extended);
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  changeRetainedPayout(extended);
  await page
    .getByRole("button", { name: "Verify and download" })
    .press("Enter");
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "Export blocked." }),
  ).toBeVisible();
  await expect(page.getByText("Mandatory checks passed.")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Verify and download" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

function changeRetainedPayout(run: string) {
  updateStoredResult(run, (original) =>
    original.replace(
      /("ordinal":0,"seed":\[[^\]]+\],"payout":)"2000000"/u,
      '$1"1000000"',
    ),
  );
}

function updateStoredResult(run: string, change: (original: string) => string) {
  const dir = process.env.EMOTIONA_DATA_DIR;
  if (!dir) throw new Error("Expected disposable E2E data");
  const db = new DatabaseSync(join(dir, "accounts.sqlite3"), {
    timeout: 5_000,
  });
  try {
    const artifact = db
      .prepare(
        "SELECT bytes FROM generation_artifacts WHERE job_id = ? AND kind = 'result'",
      )
      .get(run)?.bytes;
    if (!(artifact instanceof Uint8Array))
      throw new Error("Missing run artifact");
    const original = Buffer.from(artifact).toString();
    const changed = change(original);
    expect(changed).not.toBe(original);
    const bytes = Buffer.from(changed);
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(
      db
        .prepare(
          "UPDATE generation_artifacts SET bytes = ?, digest = ? WHERE job_id = ? AND kind = 'result'",
        )
        .run(bytes, digest, run).changes,
    ).toBe(1);
    return digest;
  } finally {
    db.close();
  }
}

async function artifacts(page: Page, run: string) {
  const [input, result] = await Promise.all([
    request(page, `${jobs}/${run}/input`),
    request(page, `${jobs}/${run}/result`),
  ]);
  expect(input.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  expect(result.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  return {
    id: run,
    inputDigest: input.etag?.slice(1, -1),
    resultDigest: result.etag?.slice(1, -1),
  };
}

async function requestPackage(
  page: Page,
  owner: string,
  run: string,
  kind: "development" | "verified",
) {
  const id = randomBytes(16).toString("hex");
  const path = `${jobs}/${run}`;
  const { inputDigest, resultDigest } = await artifacts(page, run);
  return {
    id,
    ...(await request(page, `${path}/packages`, {
      owner,
      id,
      kind,
      inputDigest,
      resultDigest,
    })),
  };
}

function inspectArchive(
  path: string,
  runId: string,
  kind: "Development" | "Verified",
) {
  const consumer = process.env.EMOTIONA_E2E_PACKAGE_CONSUMER;
  if (!consumer) throw new Error("Expected the built Rust package consumer");
  const replay = spawnSync(consumer, ["--run", path], { encoding: "utf8" });
  expect(replay.error).toBeUndefined();
  expect(replay.status, replay.stderr).toBe(0);
  expect(replay.stdout).toContain(`Run ${runId} (${kind})`);
  expect(replay.stdout).toContain("Total probability 1/1");
}

async function openExportSettings(page: Page) {
  await openUtilityPanel(page, "Inspector");
  const settings = utilityPanel(page, "Export settings");
  const tabs = settings.getByRole("tablist", { name: "Export inspector view" });
  if (await tabs.isVisible()) {
    await tabs.getByRole("tab", { name: "Package", exact: true }).click();
  }
  return settings;
}

async function downloadInStudio(page: Page, saveTo: string) {
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Readiness", exact: true }).click();
  const action = page.getByRole("button", { name: "Verify and download" });
  await expect(action).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    action.press("Enter"),
  ]);
  expect(download.suggestedFilename()).toBe("emotiona-rounds.tar");
  await download.saveAs(saveTo);
  return archiveFiles(await readFile(saveTo));
}

function archiveFiles(bytes: Buffer) {
  const files = new Map<string, Buffer>();
  for (let offset = 0; bytes[offset];) {
    const header = bytes.subarray(offset, offset + 512);
    const name = header.subarray(0, 100).toString().replace(/\0.*$/u, "");
    const size = parseInt(header.subarray(124, 135).toString(), 8);
    expect(size).toBeGreaterThan(0);
    expect(files.has(name)).toBe(false);
    files.set(name, bytes.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

function manifest(files: ReadonlyMap<string, Buffer>): unknown {
  const body = files.get("manifest.json");
  if (!body) throw new Error("Missing manifest");
  return JSON.parse(body.toString());
}

test("keeps excluded natural observations out of generation and package weights", async ({
  page,
}, testInfo) => {
  const owner =
    testInfo.project.name === "desktop"
      ? "maximum-return-desktop"
      : "maximum-return-phone";
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();

  const wide = (2n * ((1n << 64n) - 1n)).toString();

  async function search(seedBudget: number) {
    const id = randomBytes(16).toString("hex");
    const maximumReturnPolicy = { version: 1, kind: "pool-exclusion" };
    const result = await request(page, jobs, {
      version: 1,
      driver: "lines-generation-v1",
      owner,
      id,
      draft: {
        version: 1,
        evaluatorVersion: 1,
        streamVersion: 1,
        id: "maximum-return-demo",
        modeId: "base",
        maximumReturnPolicy,
        modes: [
          {
            id: "base",
            symbols: ["a", "b"],
            strips: [["b", "a"], ["a"], ["a"], ["a"], ["a"]],
            lines: [
              { id: "middle", rows: [1, 1, 1, 1, 1] },
              { id: "bend", rows: [1, 0, 1, 1, 1] },
            ],
            awards: [
              {
                symbolId: "a",
                count: 5,
                amount: ["18446744073709551615/1000000"],
                quantize: "exact",
              },
            ],
          },
        ],
      },
      plan: {
        cap: "5000000000",
        exacts: [
          { payout: "0", probability: { numerator: "1", denominator: "1" } },
        ],
        ranges: [],
      },
      settings: {
        seedPrefix: Array<number>(24).fill(0),
        seedBudget,
        evidenceSeeds: 0,
        enumerationLimit: 2,
        maxRetained: seedBudget,
      },
    });
    expect(result.status).toBe(202);
    const url = `${jobs}/${id}`;
    await expect
      .poll(async () => (await request(page, `${url}/result`)).status)
      .toBe(200);
    return { id, url, maximumReturnPolicy };
  }

  const short = await search(1);
  expect(await request(page, `${short.url}/result`)).toMatchObject({
    data: {
      pool: {
        maximumReturn: {
          excluded: 1,
          overLimit: 1,
          creditedMaximum: wide,
          rawMaximum: wide,
        },
        missingProbability: { numerator: "1", denominator: "1" },
        buckets: [{ payout: "0", outcomes: [] }],
      },
    },
  });
  for (const kind of ["development", "verified"] as const) {
    expect(await requestPackage(page, owner, short.id, kind)).toMatchObject({
      status: 422,
    });
  }
  const full = await search(12);
  expect(await request(page, `${full.url}/analysis`)).toMatchObject({
    status: 200,
    data: {
      maximumReturnPolicy: full.maximumReturnPolicy,
      distribution: {
        method: "enumerated",
        counts: { "0": 1, [wide]: 1 },
        uncappedMaximum: wide,
      },
    },
  });

  const [input, result] = await Promise.all([
    request(page, `${full.url}/input`),
    request(page, `${full.url}/result`),
  ]);
  expect(input.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  expect(result.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  await page.evaluate(
    ({ owner, run }) => {
      localStorage.setItem(
        `emotiona:generation-results:${owner}`,
        JSON.stringify({ runs: [run], selected: null }),
      );
    },
    {
      owner,
      run: {
        id: full.id,
        inputDigest: input.etag?.slice(1, -1),
        resultDigest: result.etag?.slice(1, -1),
      },
    },
  );
  await page.reload();
  await page.getByRole("button", { name: "Quick start", exact: true }).click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expectStageLoaded(page);
  const saved = page.getByRole("region", { name: "Saved results" });
  await saved.locator(`li[data-run-id="${full.id}"] button`).first().click();
  const runTab = page
    .getByRole("tablist", { name: "Inspector views" })
    .getByRole("tab", { name: "Run" });
  if (await runTab.isVisible().catch(() => false)) {
    await runTab.click();
  } else {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  const runPanel = utilityPanel(page, "Run & budget");
  await runPanel
    .getByText("Maximum return & pool details", { exact: true })
    .click();
  await expect(
    runPanel.getByText("Pool exclusion", { exact: true }),
  ).toBeVisible();
  await expect(
    runPanel.getByText("Excluded rounds", { exact: true }),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  await closePhonePanelSheet(page);
  await openStage(page, "Analyze");
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await analyze
    .getByText("Round statistics and limits", { exact: true })
    .click();
  const naturalSpread = analyze
    .getByRole("region", { name: "Natural to final" })
    .getByRole("cell", { name: "18,446,744,073,709.562×", exact: true });
  await expect(naturalSpread).toBeVisible();
  expect(
    await naturalSpread.evaluate(
      (cell) => cell.scrollWidth <= cell.clientWidth + 1,
    ),
  ).toBe(true);
  await expect(
    analyze.getByText("Reachable maximum", { exact: true }),
  ).toBeVisible();
  await expect(
    analyze.getByText("Observed raw maximum", { exact: true }),
  ).toBeVisible();
  await expect(
    analyze.getByText("Excluded search rounds", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name: "Sessions", exact: true })
    .click();
  const sessions = analyze.getByRole("region", { name: "Sessions" });
  await sessions.getByLabel("Sample seed").fill("1".repeat(64));
  await sessions.getByLabel("Rounds per session").selectOption("10");
  const runSample = () =>
    page.waitForResponse((response) =>
      response.url().endsWith(full.url + "/sample"),
    );
  const naturalSample = runSample();
  await page.getByRole("button", { name: "Run sample", exact: true }).click();
  const naturalResponse = await naturalSample;
  expect(naturalResponse.ok()).toBe(true);
  expect(await naturalResponse.json()).toMatchObject({
    source: "natural",
    draws: expect.arrayContaining([
      expect.objectContaining({
        payout: wide,
        maximumReturn: {
          policy: full.maximumReturnPolicy,
          rawAward: wide,
          creditedAward: wide,
          poolEligible: false,
        },
      }),
    ]),
  });
  const phone = isPhoneViewport(page);
  await expect(
    sessions.getByText(
      phone ? /Natural rules · seed/u : /Simulated · Natural rules/u,
    ),
  ).toBeVisible();
  if (phone)
    await sessions.getByRole("button", { name: "Edit", exact: true }).tap();
  const sampleSetup = phone
    ? page.getByRole("dialog", { name: "Sample setup" })
    : sessions;
  await sampleSetup
    .getByRole("group", { name: "Sample source" })
    .getByRole("button", { name: "Final", exact: true })
    .click();
  const finalSample = runSample();
  await sampleSetup
    .getByRole("button", { name: "Run sample", exact: true })
    .click();
  const finalResponse = await finalSample;
  expect(finalResponse.ok()).toBe(true);
  const finalData = (await finalResponse.json()) as {
    source: string;
    draws: unknown[];
  };
  expect(finalData.source).toBe("final");
  expect(finalData.draws).toHaveLength(1000);
  for (const draw of finalData.draws) {
    expect(draw).toMatchObject({
      payout: "0",
      maximumReturn: { rawAward: "0", creditedAward: "0", poolEligible: true },
    });
  }
  await expect(
    sessions.getByText(
      phone
        ? /Final weighted pool · seed/u
        : /Simulated · Final weighted pool/u,
    ),
  ).toBeVisible();
  await openStage(page, "Export");
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(page.getByText("This game has never been saved.")).toBeVisible();
  await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: "Save and download" }).click(),
  ]);
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: "Verify and download" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Package", exact: true }).click();
  const code = page.locator(".studio-export-code");
  const files = page.getByRole("group", { name: "Package files" });
  const manifestFile = files.getByRole("button", { name: /manifest\.json/u });
  const policySettings = await openExportSettings(page);
  await policySettings.getByRole("checkbox", { name: "Math report" }).uncheck();
  await policySettings
    .getByRole("checkbox", { name: "Replay evidence" })
    .uncheck();
  await closePhonePanelSheet(page);
  await expect(
    files.getByText("Manifest field summary", { exact: true }),
  ).toBeVisible();
  await manifestFile.click();
  await expect(code).toContainText('"version": 4');
  await expect(code).toContainText('"kind": "pool-exclusion"');
  const corePath = testInfo.outputPath("policy-core.tar");
  const core = await downloadInStudio(page, corePath);
  inspectArchive(corePath, full.id, "Verified");
  expect(core.size).toBe(5);
  expect(manifest(core)).toMatchObject({
    version: 4,
    maximumReturn: {
      policy: full.maximumReturnPolicy,
      rawMaximum: wide,
    },
    odds: {
      totalMass: { numerator: "1", denominator: "1" },
      rtp: { numerator: "0", denominator: "1" },
    },
  });

  const supplementedSettings = await openExportSettings(page);
  await supplementedSettings
    .getByRole("checkbox", { name: "Math report" })
    .check();
  await supplementedSettings
    .getByRole("checkbox", { name: "Replay evidence" })
    .check();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Package", exact: true }).click();
  await manifestFile.click();
  await expect(code).toContainText('"version": 4');
  await closePhonePanelSheet(page);
  await files.getByRole("button", { name: /math-report\.json/u }).click();
  await expect(
    utilityPanel(page, "Export settings").getByText(
      /Math report field summary/u,
    ),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await files.getByRole("button", { name: /replay-evidence\.json/u }).click();
  await expect(
    utilityPanel(page, "Export settings").getByText(
      /Replay evidence field summary/u,
    ),
  ).toBeVisible();
  await closePhonePanelSheet(page);
  await files.getByRole("button", { name: /events\.ndjson/u }).click();
  await expect(
    utilityPanel(page, "Export settings").getByText(/Sample retained round/u),
  ).toBeVisible();
  await expect(code).toContainText('"rawAward": "0"');

  const supplemented = await downloadInStudio(
    page,
    testInfo.outputPath("policy-supplements.tar"),
  );
  await closePhonePanelSheet(page);
  expect(supplemented.has("math-report.json")).toBe(true);
  expect(supplemented.has("replay-evidence.json")).toBe(true);
  expect(manifest(supplemented)).toMatchObject({
    version: 4,
    maximumReturn: { policy: full.maximumReturnPolicy },
  });
});

test("refines a real 197-of-200 payout without moving its exact mass", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(60_000);
  const owner =
    info.project.name === "desktop" ? "refine-desktop" : "refine-phone";
  const id = randomBytes(16).toString("hex");
  const maximumReturnPolicy = { version: 1, kind: "capped-continuation" };
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  // With this fixed prefix and three cyclic stops, 94 top-line and 103
  // middle-line wins each pay 900×. The other 103 seeds pay zero.
  const submission = await request(page, jobs, {
    version: 1,
    driver: "lines-generation-v1",
    owner,
    id,
    draft: {
      version: 1,
      evaluatorVersion: 1,
      streamVersion: 1,
      id: "weight-demo",
      modeId: "base",
      maximumReturnPolicy,
      modes: [
        {
          id: "base",
          symbols: ["a", "b"],
          strips: [["a", "b", "b"], ["a"], ["a"], ["a"], ["a"]],
          lines: [
            { id: "top", rows: [0, 0, 0, 0, 0] },
            { id: "middle", rows: [1, 1, 1, 1, 1] },
          ],
          awards: [
            { symbolId: "a", count: 5, amount: ["900"], quantize: "exact" },
          ],
        },
      ],
    },
    plan: {
      cap: "900000000",
      exacts: [
        {
          payout: "0",
          probability: { numerator: "9999", denominator: "10000" },
        },
        {
          payout: "900000000",
          probability: { numerator: "1", denominator: "10000" },
          minima: { distinctSeeds: 200 },
        },
      ],
      ranges: [],
    },
    settings: {
      seedPrefix: Array<number>(24).fill(0),
      seedBudget: 300,
      maxRetained: 300,
      evidenceSeeds: 0,
      enumerationLimit: 3,
    },
  });
  expect(submission.status, JSON.stringify(submission.data)).toBe(202);
  const resultPath = `${jobs}/${id}/result`;
  await expect
    .poll(async () => (await request(page, resultPath)).status, {
      timeout: 15_000,
    })
    .toBe(200);
  const old = await request(page, resultPath);
  const probability = { numerator: "1", denominator: "10000" };
  expect(old.data).toMatchObject({
    pool: {
      buckets: [
        { payout: "0" },
        {
          payout: "900000000",
          probability,
          diversity: { distinctSeeds: 197, patterns: 2 },
        },
      ],
      assignedRtp: { numerator: "9", denominator: "100" },
      shortfalls: [
        { actual: { distinctSeeds: 197 }, required: { distinctSeeds: 200 } },
      ],
    },
  });
  const source = await artifacts(page, id);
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
  if (!(await weightsTab.isVisible().catch(() => false))) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await expect(weightsTab).toBeVisible();
  await weightsTab.click();
  const inspector = page.getByRole("region", {
    name: "Payout weight inspector",
  });
  await inspector.getByLabel("Payout range").selectOption("900000000");
  await inspector.getByRole("button", { name: "900× payout" }).click();
  await expect(inspector.getByText("0.01%", { exact: true })).toBeVisible();
  await expect(inspector.getByText("9%", { exact: true })).toBeVisible();
  await expect(
    inspector.getByText("197 / 200 required seeds · Diversity shortfall"),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "‹ All payouts" }).click();
  await expect(
    inspector.getByRole("button", { name: "900× payout" }),
  ).toBeFocused();
  await inspector.getByRole("button", { name: "900× payout" }).click();
  await expect(inspector.getByLabel("Choose exact payout")).toHaveValue(
    "900000000",
  );
  await expect(inspector.locator(".generation-wband i")).toHaveCount(2);

  const bucket = (
    old.data as {
      pool: {
        buckets: Array<{
          outcomes: Array<{ ordinal: number; patternHash: string }>;
        }>;
      };
    }
  ).pool.buckets[1];
  const first = bucket?.outcomes[0]?.patternHash;
  const second = bucket?.outcomes.find(
    (outcome) => outcome.patternHash !== first,
  )?.patternHash;
  if (!first || !second) throw new Error("Expected two replayed patterns.");
  const refine = `${jobs}/${id}/refine-weights`;
  const invalidId = randomBytes(16).toString("hex");
  const binding = { ...source, owner, id: invalidId, payout: "900000000" };
  expect(
    await request(page, refine, {
      ...binding,
      pins: { ["0".repeat(64)]: 6000 },
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: "A pinned pattern has no retained seeds." } },
  });
  expect(
    await request(page, refine, {
      ...binding,
      pins: { [first]: 6000, [second]: 6000 },
    }),
  ).toMatchObject({
    status: 422,
    data: { error: { message: "Pinned shares exceed 100%." } },
  });
  expect(await request(page, `${jobs}/${invalidId}`)).toMatchObject({
    status: 404,
  });
  for (const digest of ["inputDigest", "resultDigest"]) {
    expect(
      await request(page, refine, {
        ...binding,
        [digest]: "0".repeat(64),
        pins: { [first]: 6000 },
      }),
    ).toMatchObject({ status: 404 });
  }
  const foreign = await browser.newPage({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await foreign.goto("/");
    await foreign.getByLabel("Username").fill("studio-guest");
    await foreign.getByLabel("Password").fill("test");
    await foreign.getByRole("button", { name: "Sign in" }).click();
    await expect(
      foreign.getByRole("heading", { name: "Your games", exact: true }),
    ).toBeVisible();
    expect(
      await request(foreign, refine, { ...binding, pins: { [first]: 6000 } }),
    ).toMatchObject({ status: 409 });
    expect(
      await request(foreign, refine, {
        ...binding,
        owner: "studio-guest",
        pins: { [first]: 6000 },
      }),
    ).toMatchObject({ status: 404 });
  } finally {
    await foreign.close();
  }

  await inspector.getByLabel("Pin pattern 1").check();
  await inspector.getByLabel("Pattern 1 share (%)").fill("100");
  await expect(inspector.getByRole("alert")).toContainText("positive share");
  const save = inspector.getByRole("button", { name: "Save as new result" });
  await expect(save).toBeDisabled();
  await inspector.getByLabel("Pattern 1 share (%)").fill("60");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected a configured viewport.");
  await page.setViewportSize({ width: 844, height: 620 });
  const tablet = page.getByRole("region", { name: "Pattern weights" });
  await expect(tablet.getByLabel("Pin pattern 1")).toBeChecked();
  await expect(tablet.getByLabel("Pattern 1 share (%)")).toHaveValue("60");
  await page.setViewportSize(viewport);
  await openUtilityPanel(page, "Inspector");
  await expect(inspector.getByLabel("Pattern 1 share (%)")).toHaveValue("60");
  let committedId: string | undefined;
  let releaseSave!: () => void;
  let reportCommitted!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const committedSave = new Promise<void>((resolve) => {
    reportCommitted = resolve;
  });
  await page.route(
    `**${refine}`,
    async (route) => {
      const committed = await route.fetch();
      expect(committed.status(), await committed.text()).toBe(202);
      committedId = ((await committed.json()) as { id: string }).id;
      reportCommitted();
      await pendingSave;
      await route.fulfill({
        status: 503,
        json: { error: { message: "Test response lost" } },
      });
    },
    { times: 1 },
  );
  await save.click();
  try {
    await committedSave;
    await page
      .getByRole("tablist", { name: "Inspector views" })
      .getByRole("tab", { name: "Bucket" })
      .click();
    await expect(inspector).toBeHidden();
    await weightsTab.click();
    await expect(inspector.getByLabel("Choose exact payout")).toHaveValue(
      "900000000",
    );
    await expect(inspector.getByLabel("Pin pattern 1")).toBeChecked();
    await expect(inspector.getByLabel("Pattern 1 share (%)")).toHaveValue("60");
    await expect(
      inspector.getByRole("button", { name: /Saving/u }),
    ).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(inspector.getByRole("alert")).toHaveText("Test response lost");
  let releaseAbortedSave!: () => void;
  let reportAbortedSave!: () => void;
  const heldResponse = new Promise<void>((resolve) => {
    releaseAbortedSave = resolve;
  });
  const heldRequest = new Promise<void>((resolve) => {
    reportAbortedSave = resolve;
  });
  await page.route(
    `**${refine}`,
    async (route) => {
      const accepted = await route.fetch();
      expect(accepted.status()).toBe(202);
      reportAbortedSave();
      await heldResponse;
      await route.fulfill({ response: accepted });
    },
    { times: 1 },
  );
  await save.click();
  try {
    await heldRequest;
    await closePhonePanelSheet(page);
    await openStage(page, "Targets");
    await openStage(page, "Generate");
    await openUtilityPanel(page, "Inspector");
    await weightsTab.click();
    await expect(inspector.getByLabel("Pattern 1 share (%)")).toHaveValue("60");
    await expect(save).toBeEnabled();
  } finally {
    releaseAbortedSave();
  }
  const refinedResponse = page.waitForResponse(
    (res) => new URL(res.url()).pathname === refine,
  );
  await save.click();
  const response = await refinedResponse;
  expect(response.status(), await response.text()).toBe(202);
  const refined = ((await response.json()) as { id: string }).id;
  expect(refined).not.toBe(id);
  expect(refined).toBe(committedId);
  expect(
    await request(page, refine, {
      ...binding,
      id: refined,
      pins: { [first]: 6500 },
    }),
  ).toMatchObject({ status: 409 });
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Saved a new result. Verify it before export." }),
  ).toBeVisible();
  await expect(
    inspector
      .getByRole("listitem")
      .filter({ hasText: "Pattern 1" })
      .getByText("60%", { exact: true }),
  ).toBeVisible();
  await expect(
    inspector
      .getByRole("listitem")
      .filter({ hasText: "Pattern 2" })
      .getByText("40%", { exact: true }),
  ).toBeVisible();
  const newResult = await request(page, `${jobs}/${refined}/result`);
  expect(newResult.etag).not.toBe(old.etag);
  expect(newResult.data).toMatchObject({
    sourceJob: id,
    weightPins: { "900000000": { [first]: 6000 } },
    pool: {
      searched: 300,
      assignedRtp: { numerator: "9", denominator: "100" },
      buckets: [
        { payout: "0" },
        {
          payout: "900000000",
          probability,
          diversity: { distinctSeeds: 197, patterns: 2 },
        },
      ],
      shortfalls: [
        { actual: { distinctSeeds: 197 }, required: { distinctSeeds: 200 } },
      ],
    },
  });
  const newBinding = await artifacts(page, refined);
  expect(newBinding.inputDigest).not.toBe(source.inputDigest);
  const sampling = {
    owner,
    inputDigest: newBinding.inputDigest,
    resultDigest: newBinding.resultDigest,
    source: "final",
    seed: Array<number>(32).fill(0),
    rounds: 32,
  };
  const samplePath = `${jobs}/${refined}/sample`;
  const sample = await request(page, samplePath, sampling);
  expect(sample).toMatchObject({
    status: 200,
    data: {
      source: sampling.source,
      inputDigest: sampling.inputDigest,
      resultDigest: sampling.resultDigest,
    },
  });
  expect((sample.data as { draws: unknown[] }).draws).toHaveLength(32);
  expect(await request(page, samplePath, sampling)).toEqual(sample);
  expect(
    await request(page, samplePath, {
      ...sampling,
      inputDigest: source.inputDigest,
      resultDigest: source.resultDigest,
    }),
  ).toMatchObject({ status: 404 });
  expect(await request(page, resultPath)).toEqual(old);
  expect(await request(page, `${jobs}/${refined}/trace/0`)).toEqual(
    await request(page, `${jobs}/${id}/trace/0`),
  );
  expect(
    await request(page, `${jobs}/${refined}/package-readiness`, {
      owner,
      inputDigest: source.inputDigest,
      resultDigest: source.resultDigest,
    }),
  ).toMatchObject({ status: 409 });
  await closePhonePanelSheet(page);
  await openStage(page, "Analyze");
  const analyze = page.getByRole("region", { name: "Analyze", exact: true });
  await expect(
    analyze.getByRole("heading", { name: "Payout ranges", exact: true }),
  ).toBeVisible();
  await openUtilityPanel(page, "Inspector");
  const rangeInspector = utilityPanel(page, "Range inspector");
  await rangeInspector.getByRole("tab", { name: "Run details" }).click();
  await expect(rangeInspector.getByRole("code")).toHaveText([refined]);
  await closePhonePanelSheet(page);
  await openStage(page, "Export");
  const refinedSettings = await openExportSettings(page);
  await expect(
    refinedSettings.getByRole("radio", { name: "Verified", exact: true }),
  ).toBeDisabled();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Package", exact: true }).click();
  await page
    .getByRole("group", { name: "Package files" })
    .getByRole("button", { name: /manifest\.json/u })
    .click();
  const fieldSummary = page.locator(".studio-export-code");
  await expect(fieldSummary).toContainText('"version": 5');
  await expect(fieldSummary).toContainText('"distributionHash"');
  await expect(fieldSummary).toContainText('"kind": "capped-continuation"');
  await closePhonePanelSheet(page);
  expect(await requestPackage(page, owner, refined, "verified")).toMatchObject({
    status: 422,
  });
  const development = await requestPackage(page, owner, refined, "development");
  expect(development).toMatchObject({ status: 201 });
  const archive = await page.request.get(
    `${jobs}/${refined}/packages/${development.id}`,
  );
  expect(archive.ok()).toBe(true);
  const bytes = await archive.body();
  const archived = info.outputPath("pinned-policy.tar");
  await writeFile(archived, bytes);
  inspectArchive(archived, refined, "Development");
  const files = archiveFiles(bytes);
  expect(manifest(files)).toMatchObject({
    version: 5,
    kind: "development",
    maximumReturn: {
      policy: maximumReturnPolicy,
      atOrAboveLimit: 197,
      rawMaximum: "900000000",
      creditedMaximum: "900000000",
    },
    origin: {
      runId: refined,
      inputDigest: newBinding.inputDigest,
      resultDigest: newBinding.resultDigest,
    },
    seedShortfalls: [{ actual: "197", required: "200" }],
  });
  expect(
    (manifest(files) as { distributionHash: string }).distributionHash,
  ).toMatch(/^[a-f0-9]{64}$/u);
  const rows = files.get("pool.ndjson")?.toString().trim().split("\n");
  expect(rows).toHaveLength(300);
  let pinnedCount = 0;
  let automaticCount = 0;
  for (const line of rows ?? []) {
    const row = JSON.parse(line) as {
      payout: string;
      ordinal: number;
      weight: { numerator: string; denominator: string };
    };
    if (row.payout !== "900000000") continue;
    const isPinned =
      bucket?.outcomes.find((outcome) => outcome.ordinal === row.ordinal)
        ?.patternHash === first;
    const { numerator, denominator } = row.weight;
    // 60% of 1/10,000 divided among 94 seeds, and 40% among 103.
    expect(BigInt(numerator) * (isPinned ? 4_700_000n : 5_150_000n)).toBe(
      BigInt(denominator) * (isPinned ? 3n : 2n),
    );
    if (isPinned) pinnedCount++;
    else automaticCount++;
  }
  expect([pinnedCount, automaticCount]).toEqual([94, 103]);

  await openStage(page, "Generate");
  await closePhonePanelSheet(page);
  await expect(
    page
      .getByRole("region", { name: "Saved results" })
      .locator(`li[data-run-id="${refined}"] button`)
      .first(),
  ).toHaveAttribute("aria-pressed", "true");
  if (isPhoneViewport(page)) {
    await page
      .getByRole("region", { name: "Live search" })
      .getByRole("button", { name: "Budget", exact: true })
      .click();
  }
  await weightsTab.click();
  const range = inspector.getByLabel("Payout range");
  const payoutDetail = inspector.getByRole("heading", { name: "900× payout" });
  await expect(range.or(payoutDetail)).toBeVisible();
  if (await range.isVisible()) {
    await range.selectOption("900000000");
    await inspector.getByRole("button", { name: "900× payout" }).click();
  }
  await expect(
    inspector.getByRole("heading", { name: "900× payout" }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Reset to automatic" }).click();
  const resetResponse = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === `${jobs}/${refined}/refine-weights`,
  );
  await save.click();
  const reset = await resetResponse;
  expect(reset.status(), await reset.text()).toBe(202);
  const automatic = ((await reset.json()) as { id: string }).id;
  expect(
    (await request(page, `${jobs}/${automatic}/result`)).data,
  ).toMatchObject({
    sourceJob: refined,
    weightPins: {},
    pool: {
      buckets: [
        { payout: "0" },
        {
          payout: "900000000",
          probability,
          conditionalShare: { numerator: "1", denominator: "197" },
        },
      ],
    },
  });
  const automaticBinding = await artifacts(page, automatic);
  const changed = updateStoredResult(automatic, (result) =>
    result.replace('"searched":300', '"searched":299'),
  );
  expect(
    await request(page, `${jobs}/${automatic}/refine-weights`, {
      ...binding,
      inputDigest: automaticBinding.inputDigest,
      resultDigest: changed,
      pins: { [first]: 6000 },
    }),
  ).toMatchObject({ status: 409 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
});
