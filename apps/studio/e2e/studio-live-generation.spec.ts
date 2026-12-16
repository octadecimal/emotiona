import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const jobs = "/api/generation/jobs";

async function openGenerate(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page.getByRole("button", { name: "Quick start" }).click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(
    page.getByRole("heading", { name: "Generate", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
}

async function start(page: Page) {
  const response = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === jobs && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Start search" }).click();
  const submitted = await response;
  expect(submitted.status(), await submitted.text()).toBe(202);
  const job = (await submitted.json()) as { id: string; inputDigest: string };
  return job;
}

test("reopens a verified terminal result from History for its owner", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openGenerate(page);
  const job = await start(page);
  const library = page.getByRole("region", { name: "Saved results" });
  const resultName = `Result ${job.id.slice(0, 8)}`;
  await expect(library.getByRole("button", { name: resultName })).toBeVisible();

  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  // Simulate a browser with no remembered generation results or live job.
  await page.evaluate(() => {
    localStorage.removeItem("emotiona:generation-results:studio-member");
    sessionStorage.removeItem("emotiona:generation-live:studio-member");
  });
  await page.reload();
  await expect(library.getByRole("button", { name: resultName })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Saved history" }).click();
  const history = page.getByRole("region", { name: "Run history" });
  await history
    .getByText(`Account run · no saved game · ${job.id.slice(0, 8)}`, {
      exact: false,
    })
    .click();
  const select = history.getByRole("button", { name: "Select verified run" });
  await expect(select).toBeVisible();
  const resultPath = `${jobs}/${job.id}/result`;
  await page.route(
    `**${resultPath}`,
    async (route) => {
      // Preserve the server's strong ETag while changing the artifact bytes.
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\n` });
    },
    { times: 1 },
  );
  await select.click();
  await expect(history.getByRole("alert")).toHaveText(
    "Run evidence failed verification.",
  );
  await expect(library.getByRole("button", { name: resultName })).toHaveCount(
    0,
  );
  await select.click();
  await expect(
    library.getByRole("button", { name: resultName }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(library.getByText("Retained seeds")).toBeVisible();

  const origin = new URL(page.url()).origin;
  const signIn = await page.request.post("/api/auth/login", {
    headers: { Origin: origin },
    data: { username: "studio-guest", password: "test" },
  });
  expect(signIn.ok()).toBe(true);
  expect((await page.request.get(resultPath)).status()).toBe(404);
  await openGenerate(page);
  await expect(library).toContainText("Completed and short searches");
  await expect(library.getByRole("button", { name: resultName })).toHaveCount(
    0,
  );
});

test("opens and extends a real short result with independently verified artifact identities", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openGenerate(page);
  const job = await start(page);
  const library = page.getByRole("region", { name: "Saved results" });
  const saved = library.getByRole("button", {
    name: `Result ${job.id.slice(0, 8)}`,
  });
  await saved.click();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const [input, result] = await Promise.all([
    page.request.get(`${jobs}/${job.id}/input`),
    page.request.get(`${jobs}/${job.id}/result`),
  ]);
  expect(input.ok()).toBe(true);
  expect(result.ok()).toBe(true);
  const inputTag = input.headers().etag?.slice(1, -1);
  expect(inputTag).toMatch(/^[a-f0-9]{64}$/u);
  expect(inputTag).not.toBe(job.inputDigest);
  const savedRun = await page.evaluate(() => {
    const raw = localStorage.getItem(
      "emotiona:generation-results:studio-member",
    );
    return raw ? (JSON.parse(raw) as { runs: unknown[] }).runs[0] : null;
  });
  expect(savedRun).toEqual({
    id: job.id,
    inputDigest: inputTag,
    resultDigest: result.headers().etag?.slice(1, -1),
  });

  await page.reload();
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await expect(library.getByText("Retained seeds")).toBeVisible();
  await expect(page.getByTestId("live-cursor")).toHaveText("128 / 128");
  await page.getByRole("button", { name: "Extend budget" }).click();
  const extension = page.waitForResponse(
    (res) => new URL(res.url()).pathname === `${jobs}/${job.id}/extend`,
  );
  await page
    .getByRole("button", { name: "Extend search", exact: true })
    .click();
  const followed = await extension;
  expect(followed.status(), await followed.text()).toBe(202);
  expect(await followed.json()).toMatchObject({ cursor: 128, seedCount: 256 });
  await expect(page.getByTestId("live-cursor")).toHaveText("256 / 256", {
    timeout: 15_000,
  });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

  // The status digest is owner/job-bound and must never stand in for the
  // digest of the canonical input artifact.
  await page.evaluate(({ id, inputDigest }) => {
    const key = "emotiona:generation-results:studio-member";
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      runs: Array<{ id: string; inputDigest: string }>;
      selected: string;
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        ...stored,
        runs: stored.runs.map((run) =>
          run.id === id ? { ...run, inputDigest } : run,
        ),
      }),
    );
  }, job);
  await page.reload();
  await expect(saved).toHaveAttribute("aria-pressed", "false");
  await saved.click();
  await expect(library.getByRole("alert")).toHaveText(
    "This saved result no longer matches its generation job.",
  );
  await expect(saved).toHaveAttribute("aria-pressed", "false");
});

test("seeks while discovery continues and pauses the owner job without publishing stale progress", async ({
  page,
  context,
}, info) => {
  test.setTimeout(60_000);
  await context.clearCookies();
  await page.goto("/sign-in");
  await page
    .getByLabel("Username")
    .fill(
      info.project.name === "desktop" ? "temporary-desktop" : "temporary-phone",
    );
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("button", { name: "Try Studio preview" }),
  ).toBeVisible();
  await openGenerate(page);
  await page.getByRole("button", { name: "Thorough" }).click();
  // Hold a real progress response in flight while the live control changes
  // state. The resumed feed must reconcile from the server's paused cursor.
  let release: () => void = () => undefined;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  const observed = new Set<number>();
  let holding = false;
  await page.route(`**${jobs}/*/progress`, async (route) => {
    const response = await route.fetch();
    if (response.ok()) {
      const { pool } = (await response.json()) as {
        pool: { searched: number };
      };
      observed.add(pool.searched);
      if (!holding && observed.size === 3) {
        holding = true;
        await delayed;
      }
    }
    await route.fulfill({ response }).catch(() => undefined);
  });
  try {
    const job = await start(page);
    const seek = page.getByRole("slider", { name: "Discovery position" });
    await expect(seek).toBeEnabled();
    await seek.press("Home");
    const recorded = page.getByTestId("recorded-cursor");
    const earlier = await recorded.textContent();
    await expect.poll(() => holding, { timeout: 10_000 }).toBe(true);
    const liveCursor = await page.getByTestId("live-cursor").textContent();
    expect(
      Number(liveCursor?.split(" / ")[0]?.replaceAll(",", "")),
    ).toBeGreaterThan(Number(earlier?.split(" ")[0]?.replaceAll(",", "")));
    await expect(recorded).toHaveText(earlier ?? "");
    await page.getByRole("button", { name: "Pause job" }).click();
    await expect(
      page.getByRole("region", { name: "Live search" }).getByRole("status"),
    ).toContainText("Job paused");
    const paused = await page.request.get(`${jobs}/${job.id}`);
    expect(await paused.json()).toMatchObject({ state: "paused" });
    await expect(recorded).toHaveText(earlier ?? "");
    await page.getByRole("button", { name: "End search" }).click();
    await expect(
      page.getByRole("button", { name: "Start search" }),
    ).toBeVisible();
    const next = await start(page);
    expect(next.id).not.toBe(job.id);
    release();
    await expect(
      page.getByRole("region", { name: "Live search" }),
    ).toContainText(next.id.slice(0, 8));
    await expect(page.getByTestId("live-cursor")).toHaveText(/ \/ 128$/u);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("keeps status available when a Thorough checkpoint waits for a worker slot", async ({
  page,
  context,
}, info) => {
  test.setTimeout(60_000);
  await context.clearCookies();
  await page.goto("/sign-in");
  await page
    .getByLabel("Username")
    .fill(info.project.name === "desktop" ? "saved-desktop" : "saved-phone");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("button", { name: "Try Studio preview" }),
  ).toBeVisible();
  await openGenerate(page);
  await page.getByRole("button", { name: "Thorough" }).click();

  await page.route(
    `**${jobs}/*/progress`,
    async (route) => {
      await route.fulfill({
        status: 429,
        json: {
          error: {
            code: "job_capacity",
            message: "Generation capacity has been reached.",
            path: "worker_slots",
          },
        },
      });
    },
    { times: 1 },
  );
  const job = await start(page);
  const status = page
    .getByRole("region", { name: "Live search" })
    .getByRole("status");
  await expect(status).toContainText(
    "Waiting for a worker slot to read progress",
  );
  await expect(status).not.toContainText("Reconnecting");
  expect((await page.request.get(`${jobs}/${job.id}`)).ok()).toBe(true);
  await expect(
    page.getByRole("region", { name: "Recorded discovery" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(status).not.toContainText("Waiting for a worker slot");
});

test("keeps the owner reconnect pointer on foreign-session 404 and stops on invalid evidence", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openGenerate(page);
  const job = await start(page);
  const slot = "emotiona:generation-live:studio-member";
  const stored = await page.evaluate(
    (key) => sessionStorage.getItem(key),
    slot,
  );
  await expect(
    page
      .getByRole("region", { name: "Saved results" })
      .getByRole("button", { name: `Result ${job.id.slice(0, 8)}` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Targets", exact: true }).click();

  const origin = new URL(page.url()).origin;
  async function signIn(username: string) {
    const response = await page.request.post("/api/auth/login", {
      headers: { Origin: origin },
      data: { username, password: "test" },
    });
    expect(response.ok()).toBe(true);
  }
  await page.route(
    `**${jobs}/${job.id}`,
    async (route) => {
      await signIn("studio-guest");
      await route.continue();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  const live = page.getByRole("region", { name: "Live search" });
  await expect(live.getByRole("alert")).toHaveText(
    "Sign back in as studio-member to reconnect.",
  );
  await expect(page.getByTestId("live-cursor")).toHaveCount(0);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), slot)).toBe(
    stored,
  );

  await signIn("studio-member");
  await live.getByRole("button", { name: "Reconnect" }).click();
  await expect(page.getByTestId("live-cursor")).toHaveText("128 / 128");
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  await page.route(
    `**${jobs}/${job.id}`,
    (route) => route.fulfill({ json: { id: job.id, state: "unrecognized" } }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(live.getByRole("alert")).toHaveText(
    "Studio received invalid generation evidence.",
  );
  await expect(live.getByRole("status")).toHaveText("Updates stopped");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), slot)).toBe(
    stored,
  );
});
