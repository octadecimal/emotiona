import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { decodeLinesDraft } from "../src/studio-preview/lines-draft";
import { orchardLines } from "../src/studio-preview/lines-starter";
import {
  encodeEditor,
  operationId,
  revisionDefinition,
} from "../src/studio-preview/revision-client";
import { fraction } from "../src/targets/allocation-fraction";
import { share } from "../src/targets/live-mix-starter";

function scatter(id: string, symbol: string, count: number, amount: string) {
  return {
    id,
    kind: "scatter",
    direction: "left-to-right",
    minimum: count,
    priority: 0,
    exclusive: false,
    overlap: true,
    within: "highest",
    symbols: [symbol],
    awards: [{ count, amount }],
  };
}

async function saveAttainableGame(page: Page) {
  // Five adjacent Stars enter one 3× feature spin. Five adjacent Cherries
  // instead pay 2× on the paid spin. Mixed triples pay zero.
  const draft = decodeLinesDraft({
    ...orchardLines,
    strips: [
      [...Array<string>(5).fill("star"), ...Array<string>(5).fill("cherry")],
      ["lemon"],
      ["lemon"],
      ["lemon"],
      ["lemon"],
    ],
    lines: [],
    awards: [],
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        scatter("base-pay", "cherry", 3, "2000000"),
        scatter("feature-pay", "diamond", 15, "3000000"),
      ],
    },
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 1,
      retriggerSpins: 1,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    featureWeights: orchardLines.symbols.map(({ id }) => [
      id,
      id === "diamond" ? 1 : 0,
    ]),
    targets: {
      cap: 10_000_000n,
      zero: { share: share(fraction(65n, 100n), "locked") },
      ranges: [
        {
          lower: 1n,
          upper: 10_000_000n,
          share: share(fraction(35n, 100n), "locked"),
          exacts: [
            { payout: 2_000_000n, share: share(fraction(9n, 35n)) },
            { payout: 3_000_000n, share: share(fraction(26n, 35n)) },
          ],
          remainder: { share: share(fraction(0n)) },
        },
      ],
    },
  });
  const origin = new URL(page.url()).origin;
  const contextReply = await page.request.get("/api/games");
  const { context } = (await contextReply.json()) as { context: string };
  const send = (operation: object) =>
    page.request.post("/api/games", {
      headers: { Origin: origin },
      data: { version: 1, context, operation },
    });
  const created = await send({
    type: "create",
    operationId: operationId(),
    title: "Attainable Free Spins",
    visibility: "private",
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { gameId } = (await created.json()) as { gameId: string };
  const saved = await send({
    type: "saveVersionedDraft",
    operationId: operationId(),
    gameId,
    expectedDraftVersion: 0,
    definition: await revisionDefinition(draft),
    editor: encodeEditor(draft),
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  return gameId;
}

test("replays an attainable editable Free Spins mix from a verified selected generation run", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  const gameId = await saveAttainableGame(page);
  await page.goto("/?studio-preview=game&studio-draft=" + gameId);
  await page.getByRole("button", { name: "Try Studio preview" }).click();
  await page
    .getByRole("button", { name: "Features", exact: true })
    .click({ timeout: 10_000 });
  await page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Retrigger/u })
    .click();
  await page.getByLabel("Retrigger threshold", { exact: true }).fill("4");
  await page.getByRole("button", { name: "Apply rule" }).click();
  await page.getByRole("button", { name: "Targets", exact: true }).click();

  const panel = page.getByRole("region", { name: "Complete-round partitions" });
  await panel
    .getByText("Current game's round targets", { exact: true })
    .click();
  await panel.getByRole("textbox", { name: "Seeds", exact: true }).fill("0");
  await panel
    .getByRole("button", { name: "Replay seeds", exact: true })
    .click();
  await expect(
    panel.getByText("Missing payout coverage in the replayed seeds."),
  ).toBeVisible();
  const joint = panel
    .locator("summary")
    .filter({ hasText: "Joint round targets" });
  await joint.click();
  await panel.getByLabel("Target metric").selectOption("visits");
  await panel.getByLabel("Target value").fill("26");
  await panel
    .getByRole("button", { name: "Apply target to planned mix" })
    .click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();

  const jobs = "/api/generation/jobs";
  const jobResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === jobs &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("checkbox", { name: "Search payout targets only" })
    .check();
  await page.getByRole("button", { name: "Start payout-only search" }).click();
  const submitted = await jobResponse;
  expect(submitted.status(), await submitted.text()).toBe(202);
  const { id } = (await submitted.json()) as { id: string };
  const saved = page
    .getByRole("region", { name: "Saved results" })
    .getByRole("button", { name: "Result " + id.slice(0, 8) });
  await saved.click({ timeout: 30_000 });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  await panel
    .getByRole("button", { name: "Replay selected run seeds" })
    .click();
  await expect(
    panel.getByText(/reconcile exactly on these seeds/),
  ).toBeVisible();
  await expect(
    panel.locator('dl[aria-label="Complete-round metrics"] dd'),
  ).toHaveText(["18", "78", "26%", "3×", "0", "1.7784"]);

  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await page.getByRole("button", { name: "Extend budget" }).click();
  const extend = page.getByRole("button", {
    name: "Extend payout-only search",
  });
  await expect(extend).toBeDisabled();
  const consent = page.getByRole("checkbox", {
    name: "Extend the frozen payout search only",
  });
  await consent.check();
  await expect(extend).toBeEnabled();
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  if (!(await panel.getByLabel("Target value", { exact: true }).isVisible()))
    await joint.click();
  await panel.getByLabel("Target metric").selectOption("extensions");
  await panel.getByLabel("Target value").fill("0");
  await panel
    .getByRole("button", { name: "Apply target to planned mix" })
    .click();
  await page.getByRole("button", { name: "Continue to Generate" }).click();
  await expect(consent).not.toBeChecked();
  await expect(extend).toBeDisabled();
  await consent.check();
  const extension = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${jobs}/${id}/extend`,
  );
  await extend.click();
  const extended = await extension;
  expect(extended.status(), await extended.text()).toBe(202);

  await page.getByRole("button", { name: "Targets", exact: true }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.reload();
  await panel
    .getByText("Current game's round targets", { exact: true })
    .click();
  await expect(joint).toHaveText("Joint round targets · 2");
  await expect(panel.getByText(/Showing replays at/)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
