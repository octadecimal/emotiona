import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { decodeLinesDraft } from "../src/studio-preview/lines-draft";
import { orchardLines } from "../src/studio-preview/lines-starter";
import {
  encodeEditor,
  revisionDefinition,
} from "../src/studio-preview/revision-client";
import { fraction } from "../src/targets/allocation-fraction";
import { share } from "../src/targets/live-mix-starter";
import { isPhoneViewport, undoDraft } from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const fixture = decodeLinesDraft({
  ...orchardLines,
  symbols: orchardLines.symbols.filter(({ id }) =>
    ["cherry", "lemon"].includes(id),
  ),
  strips: Array.from({ length: 5 }, () => ["cherry", "lemon"]),
  lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
  awards: [
    { symbolId: "cherry", count: 3, multiplier: "0.1" },
    { symbolId: "cherry", count: 4, multiplier: "0.5" },
    { symbolId: "cherry", count: 5, multiplier: "2" },
    { symbolId: "lemon", count: 5, multiplier: "3" },
  ],
  paytable: {
    increment: "0.1",
    rules: [{ symbolId: "cherry", count: 3, policy: "Locked" }],
  },
  targets: {
    roundTargets: [
      {
        label: "Feature visit rate",
        constraints: [
          { metric: "visits", relation: ">=", value: fraction(1n, 10n) },
        ],
      },
    ],
    cap: 3_000_000n,
    zero: { share: share(fraction(65n, 100n), "locked") },
    ranges: [
      {
        lower: 1n,
        upper: 3_000_000n,
        share: share(fraction(35n, 100n)),
        exacts: [
          { payout: 2_000_000n, share: share(fraction(9n, 35n)) },
          { payout: 3_000_000n, share: share(fraction(26n, 35n)) },
        ],
        remainder: { share: share(fraction(0n)) },
      },
    ],
  },
});

async function operation(page: Page, operation: object) {
  const response = await page.request.get("/api/games");
  const account = (await response.json()) as { context: string };
  const result = await page.request.post("/api/games", {
    headers: { Origin: new URL(page.url()).origin },
    data: { context: account.context, version: 1, operation },
  });
  expect(result.ok(), await result.text()).toBeTruthy();
  return (await result.json()) as {
    gameId: string;
    revisionId?: string;
    definition?: string;
    editor?: string;
  };
}

test("requires revision consent to sweep payouts and supports reproduction, cancellation and undo", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const owner =
    testInfo.project.name === "desktop" ? "analysis-desktop" : "analysis-phone";
  await page.goto("/");
  await page.getByLabel("Username").fill(owner);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Emotiona Studio", exact: true }),
  ).toBeVisible();

  const { gameId } = await operation(page, {
    type: "create",
    title: "Sweep fixture",
    visibility: "private",
    operationId: randomUUID(),
  });
  await operation(page, {
    type: "saveVersionedDraft",
    gameId,
    operationId: randomUUID(),
    expectedDraftVersion: 0,
    definition: await revisionDefinition(fixture),
    editor: encodeEditor(fixture),
  });
  const readSource = () => operation(page, { type: "versionedDraft", gameId });
  const source = await readSource();
  const { revisionId } = await operation(page, {
    type: "nameRevision",
    gameId,
    operationId: randomUUID(),
    expectedDraftVersion: 1,
    name: "Before sweep",
  });
  expect(revisionId).toBeTruthy();
  const readRevision = () =>
    operation(page, { type: "revision", gameId, revisionId });
  const named = await readRevision();
  await page.reload();
  await page
    .getByRole("button", { name: "Open Sweep fixture", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Studio stages" })
    .getByRole("button", { name: "Analyze" })
    .click();
  const nav = page.getByRole("navigation", { name: "Analysis views" });
  await nav.getByRole("button", { name: "Parameter Sweep" }).click();
  const sweep = page.getByRole("region", { name: "Parameter Sweep" });
  if (!isPhoneViewport(page)) {
    const original = page.viewportSize();
    await page.setViewportSize({ width: 1100, height: 800 });
    const navBox = await nav.boundingBox();
    const sweepBox = await sweep.boundingBox();
    expect(navBox).not.toBeNull();
    expect(sweepBox).not.toBeNull();
    expect(Math.round(navBox!.width)).toBe(180);
    expect(sweepBox!.x).toBeGreaterThanOrEqual(navBox!.x + navBox!.width);
    expect(sweepBox!.width).toBeGreaterThan(450);
    if (original) await page.setViewportSize(original);
  }
  const parameter = sweep.getByRole("combobox", {
    name: "Parameter",
    exact: true,
  });
  await expect(
    parameter.getByRole("option", { name: "Cherry · 3 matches" }),
  ).toHaveCount(0);
  await parameter.selectOption({ label: "Cherry · 4 matches" });
  await sweep
    .getByRole("combobox", { name: "Seeds per point" })
    .selectOption("256");
  await sweep.getByLabel(/Lower bound/u).fill("0.4");
  await sweep.getByLabel(/Upper bound/u).fill("0.6");
  const consent = sweep.getByRole("checkbox", {
    name: "Sweep payout targets only for this draft revision",
  });
  const preview = sweep.getByRole("button", { name: "Preview sweep" });
  const reproduce = sweep.getByRole("button", { name: /Reproduce center/u });
  await expect(consent).not.toBeChecked();
  await expect(preview).toBeDisabled();
  await expect(sweep.getByRole("button", { name: "Start sweep" })).toHaveCount(
    0,
  );
  await consent.check();
  await preview.click();
  await expect(
    sweep.getByText(/768 search seeds across 3 jobs/u),
  ).toBeVisible();
  await sweep.getByRole("button", { name: "Start sweep" }).click();
  await expect(sweep.getByText("Sweep finished.", { exact: true })).toBeVisible(
    { timeout: 30_000 },
  );
  await expect(sweep.locator("svg.analysis-plot-deep")).toBeVisible();
  const sweepSlider = sweep.getByRole("slider", {
    name: "Inspect sweep point",
  });
  await expect(sweepSlider).toBeVisible();
  await sweepSlider.press("End");
  await expect(sweepSlider).toHaveAttribute("aria-valuetext", "Upper 0.6×");
  for (const [name, rtp] of [
    ["Lower", "17.5%"],
    ["Center", "17.8125%"],
    ["Upper", "18.125%"],
  ] as const) {
    const point = sweep.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: new RegExp(`^${name} ·`, "u") }),
    });
    await expect(point.getByRole("status")).toContainText("succeeded");
    await expect(point.getByText(rtp, { exact: true })).toBeVisible();
  }
  await reproduce.click();
  await expect(
    sweep.getByText("Center reproduced. Both artifact digests match."),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Overview" }).click();
  await nav.getByRole("button", { name: "Parameter Sweep" }).click();
  await expect(
    sweep.getByRole("heading", { name: "Center reproduction · 0.5×" }),
  ).toBeVisible();
  expect(await readSource()).toEqual(source);

  await sweep.getByRole("button", { name: "Adopt 0.6×" }).click();
  const readEditor = async () => (await readSource()).editor;
  const adopted = encodeEditor({
    ...fixture,
    awards: fixture.awards.map((award) =>
      award.symbolId === "cherry" && award.count === 4
        ? { ...award, multiplier: "0.6" }
        : award,
    ),
  });
  await expect.poll(readEditor).toBe(adopted);
  await expect(consent).not.toBeChecked();
  await expect(preview).toBeDisabled();
  await expect(reproduce).toBeDisabled();
  await undoDraft(page);
  await expect.poll(readEditor).toBe(source.editor);
  await expect(consent).not.toBeChecked();
  await expect(preview).toBeDisabled();
  await expect(reproduce).toBeDisabled();
  await consent.check();
  await expect(reproduce).toBeEnabled();
  await preview.click();

  // Pause the second real job before exposing its submission response so the
  // cancel button tests a live worker independently of machine speed.
  let submissions = 0;
  await page.route("**/api/generation/jobs", async (route) => {
    if (route.request().method() !== "POST" || ++submissions !== 2) {
      await route.continue();
      return;
    }
    const created = await route.fetch();
    expect(created.ok(), await created.text()).toBeTruthy();
    const job = (await created.json()) as { id: string };
    const paused = await page.request.post(
      `/api/generation/jobs/${job.id}/pause`,
      {
        headers: { Origin: new URL(page.url()).origin },
        data: { owner },
      },
    );
    expect(paused.ok(), await paused.text()).toBeTruthy();
    await route.fulfill({ response: paused });
  });
  await sweep.getByRole("button", { name: "Start sweep" }).click();
  await expect(sweep.getByText(/^paused ·/u)).toBeVisible();
  await sweep.getByRole("button", { name: "Cancel sweep" }).click();
  await expect(
    sweep.getByText("Sweep cancelled. Started jobs remain in run history."),
  ).toBeVisible();
  await expect(sweep.getByText(/^cancelled ·/u)).toBeVisible();
  await expect(sweep.getByText("Not started", { exact: true })).toBeVisible();
  expect(submissions).toBe(2);
  expect((await readSource()).definition).toBe(source.definition);
  expect(await readRevision()).toEqual(named);
  const history = await page.request.get("/api/generation/history");
  const data = (await history.json()) as {
    runs: {
      state: string;
      provenance: {
        sweep: {
          studyId: string;
          sourceMathHash: string;
          parameterKind: string;
          parameterKey: string;
          parameterLabel: string;
          modeId: string;
          point: number;
          pointCount: number;
          centerPoint: number;
          valueLabel: string;
          payoutOnly?: boolean;
        } | null;
      };
    }[];
  };
  const cancelled = data.runs.find(({ state }) => state === "cancelled")
    ?.provenance.sweep;
  expect(cancelled).toMatchObject({
    parameterKind: "paytable-award",
    parameterKey: "paytable:cherry:4",
    parameterLabel: "Cherry · 4 matches",
    modeId: "base",
    point: 1,
    pointCount: 3,
    centerPoint: 1,
    valueLabel: "0.5×",
    payoutOnly: true,
    sourceMathHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
  });
  expect(
    data.runs.filter(
      ({ provenance }) => provenance.sweep?.studyId === cancelled?.studyId,
    ),
  ).toHaveLength(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
});
