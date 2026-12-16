import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";

const jobs = "/api/generation/jobs";
const owner = "studio-member";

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
      return { status: response.status, data };
    },
    { path, body },
  );
}

test("reconnects to real generation evidence and extends a short pool", async ({
  page,
}) => {
  const id = randomBytes(16).toString("hex");
  const extended = randomBytes(16).toString("hex");
  await page.goto("/");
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
});
