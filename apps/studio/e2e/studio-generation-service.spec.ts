import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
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
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: /Quick start/u }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await expect(page.getByText("Mandatory checks passed.")).toBeVisible();
  await expect(
    page.getByText(/Checks apply to this run’s frozen payout plan/u),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: "Development" })).toBeEnabled();
  await page
    .locator("summary")
    .filter({ hasText: "Exact payout mix" })
    .press("Enter");
  await expect(page.getByText(/100% of required probability/u)).toBeVisible();
  await page
    .getByRole("button", { name: "Package", exact: true })
    .press("Enter");
  const file = page.getByLabel("Package file");
  await file.selectOption("events.ndjson");
  await expect(page.locator(".studio-export-code")).toContainText(
    "round-completed",
  );
  await page
    .getByRole("button", { name: "Step through a round" })
    .press("Enter");
  const position = page.getByRole("slider", { name: "Event position" });
  await expect(position).toHaveAttribute("aria-valuetext", /Event 1 of/u);
  await position.press("End");
  await expect(page.getByText(/Running total 2×/u)).toBeVisible();
  await position.press("ArrowLeft");
  await expect(
    page
      .getByRole("table", { name: "Revealed grid" })
      .getByText("Win", { exact: true }),
  ).toHaveCount(5);
  await expect(page.locator(".studio-export-code")).toContainText(
    '"id": "middle"',
  );

  const readyArchive = testInfo.outputPath("verified-core.tar");
  await page.getByRole("checkbox", { name: "Math report" }).uncheck();
  await page.getByRole("checkbox", { name: "Replay evidence" }).uncheck();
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

  const selector = page.getByLabel("Generation run");
  await selector.selectOption(id);
  await expect(page.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await expect(
    page.getByText("Development only. Distinct seeds fall short."),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: "Verified" })).toBeDisabled();
  await page
    .locator("summary")
    .filter({ hasText: "Mandatory diversity" })
    .press("Enter");
  await expect(page.getByText(/1 of 2 required distinct seeds/u)).toBeVisible();
  await page.getByRole("checkbox", { name: "Replay evidence" }).uncheck();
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

  await selector.selectOption(uncovered);
  await expect(page.getByText("Both package types are blocked.")).toBeVisible();
  await expect(
    page.getByText("Uncovered payout", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Verify and download" }),
  ).toBeDisabled();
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
    const changed = original.replace(
      /("ordinal":0,"seed":\[[^\]]+\],"payout":)"2000000"/u,
      '$1"1000000"',
    );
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

async function downloadInStudio(page: Page, saveTo: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Verify and download" }).press("Enter"),
  ]);
  expect(download.suggestedFilename()).toBe("emotiona-rounds.tar");
  await download.saveAs(saveTo);
  const bytes = await readFile(saveTo);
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
