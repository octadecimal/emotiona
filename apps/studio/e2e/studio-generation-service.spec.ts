import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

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

test("reconnects to real generation evidence and extends a short pool", async ({
  page,
}, testInfo) => {
  const owner =
    testInfo.project.name === "desktop"
      ? "generation-desktop"
      : "generation-phone";
  const id = randomBytes(16).toString("hex");
  const extended = randomBytes(16).toString("hex");
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();
  const submission = await request(page, jobs, {
    version: 1,
    driver: "lines-generation-v1",
    owner,
    id,
    draft: {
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
          awards: [
            { symbolId: "A", count: 5, amount: ["2"], quantize: "exact" },
          ],
        },
      ],
    },
    plan: {
      cap: "5000000",
      exacts: [
        {
          payout: "2000000",
          probability: { numerator: "1", denominator: "1" },
          minima: { distinctSeeds: 2 },
        },
      ],
      ranges: [],
    },
    settings: {
      seedPrefix: Array<number>(24).fill(0),
      seedBudget: 1,
      evidenceSeeds: 0,
      enumerationLimit: 1,
      maxRetained: 1,
    },
  });
  expect(submission.status).toBe(202);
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
  await downloadPackage(page, id, development.id);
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
  const verified = await requestPackage(page, owner, extended, "verified");
  expect(verified).toMatchObject({ status: 201, data: { kind: "verified" } });
  await downloadPackage(page, extended, verified.id);
});

async function requestPackage(
  page: Page,
  owner: string,
  run: string,
  kind: "development" | "verified",
) {
  const id = randomBytes(16).toString("hex");
  const path = `${jobs}/${run}`;
  const [input, result] = await Promise.all([
    request(page, `${path}/input`),
    request(page, `${path}/result`),
  ]);
  expect(input.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  expect(result.etag).toMatch(/^"[a-f0-9]{64}"$/u);
  return {
    id,
    ...(await request(page, `${path}/packages`, {
      owner,
      id,
      kind,
      inputDigest: input.etag?.slice(1, -1),
      resultDigest: result.etag?.slice(1, -1),
    })),
  };
}

async function downloadPackage(page: Page, run: string, id: string) {
  const path = `${jobs}/${run}/packages/${id}`;
  const response = await page.request.head(path);
  expect(response.status()).toBe(200);
  await page.evaluate((href) => {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = "Download test package";
    document.body.prepend(link);
  }, path);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download test package" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("emotiona-rounds.tar");
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, "manifest.json".length).toString()).toBe(
    "manifest.json",
  );
  expect(response.headers().etag).toBe(
    `"${createHash("sha256").update(bytes).digest("hex")}"`,
  );
  await page
    .getByRole("link", { name: "Download test package" })
    .evaluate((link) => link.remove());
}
