// Proposals in Ask Studio. One journey on each screen asks the recorded source;
// the others answer the chat request themselves, because a server takes ten
// messages a minute from one account and studio-chat.spec.ts shares it.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { saveDraft, undoDraft } from "./studio-panels";

test.use({ storageState: { cookies: [], origins: [] } });

const vague = "bring it back to 96% and make it more volatile";
const lower = "target 94% RTP";
const rebalanceAdded =
  "Studio also rebalances, because you asked for a target the game already has.";

const goals = {
  [vague]: [
    { goal: "rtp", rtp: "96" },
    { goal: "volatility", volatility: "more" },
  ],
  [lower]: [{ goal: "rtp", rtp: "94" }],
};

/** Answers chat messages as the recorded source would. */
async function answerHere(page: Page) {
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const { message } = route.request().postDataJSON() as {
      message: keyof typeof goals;
    };
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({
          reply: { kind: "goals", say: [], goals: goals[message] },
        }),
        model: null,
        cost: null,
      },
    });
  });
}

/** Answers chat messages with one edit of the five-cherry award. */
async function answerFive(page: Page, award: () => string) {
  await page.route("**/api/studio/chat", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      json: {
        version: 1,
        status: "reply",
        source: "recorded",
        reply: JSON.stringify({
          reply: {
            kind: "edit",
            edits: [{ symbol: "s1", count: 5, award: award(), mode: null }],
          },
        }),
        model: null,
        cost: null,
      },
    });
  });
}

const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask Studio", exact: true });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Ask Studio", exact: true });
const sheet = (page: Page) =>
  page.getByRole("dialog", { name: "Ask Studio", exact: true });
const field = (page: Page) =>
  bar(page).getByRole("textbox", { name: "Ask Studio" });
const strip = (page: Page) => page.getByRole("status", { name: "Preview" });
const proposedCells = (page: Page) =>
  page.getByRole("button", { name: /proposed .*, not applied/u });
const cell = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`, "u") });

async function openOrchard(page: Page) {
  await page.goto("/");
  await page.getByLabel("Username").fill("studio-root");
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
  await expect(askButton(page)).toBeVisible();
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
}

/** The mockup's game: Orchard with Free Spins. */
async function openFreeSpins(page: Page) {
  await openOrchard(page);
  await page.getByRole("button", { name: "Features", exact: true }).click();
  await page.getByRole("button", { name: "Enable Free Spins" }).click();
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
}

async function ask(page: Page, message: string) {
  await askButton(page).click();
  await field(page).fill(message);
  await field(page).press("Enter");
}

const paytable = (page: Page) =>
  page.getByRole("table", { name: "Paytable" }).innerText();

/** Apply asks first, as the panels do, when planned payouts are at risk. */
const atRisk = (page: Page) =>
  page.getByRole("alertdialog", { name: "Planned payouts at risk" });

async function setAward(page: Page, name: string, award: string) {
  await cell(page, name).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const lock = inspector.getByRole("switch", { name: "Lock" });
  if (!(await lock.isChecked())) await lock.click();
  await inspector.getByLabel("Award ×").fill(award);
  await page
    .getByRole("group", { name: "Pending paytable award actions" })
    .getByRole("button", { name: "Apply" })
    .click();
}

test.describe("on a desktop", { tag: "@desktop" }, () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("proposes, previews, goes out of date, recalculates and applies", async ({
    page,
  }) => {
    await openFreeSpins(page);
    const before = await paytable(page);
    await ask(page, vague);

    const proposal = bar(page).getByRole("article", { name: "Proposal" });
    await expect(proposal).toBeVisible();
    await expect(
      proposal.getByRole("rowheader", { name: "Natural RTP" }),
    ).toBeVisible();
    await expect(
      proposal.getByRole("rowheader", { name: "Volatility profile" }),
    ).toHaveCount(1);
    // 96% is already the target, so Studio says it rebalances too.
    await expect(proposal.getByText(rebalanceAdded)).toBeVisible();
    expect(await paytable(page)).toBe(before);

    // Pointing at a change marks its cell; leaving unmarks it.
    const change = proposal.getByRole("listitem", {
      name: /× .*Highlights the cell/u,
    });
    await change.first().focus();
    await expect(page.locator("[data-peek-to]")).toHaveCount(1);
    await change.first().blur();
    await expect(page.locator("[data-peek-to]")).toHaveCount(0);

    const preview = proposal.getByRole("button", {
      name: "Preview in paytable",
    });
    await preview.click();
    await expect(preview).toHaveAttribute("aria-pressed", "true");
    await expect(strip(page)).toContainText("proposed, not applied");
    await expect(proposedCells(page).first()).toBeVisible();

    // Ending the preview shows the draft, which it never touched.
    await strip(page).getByRole("button", { name: "End preview" }).click();
    expect(await paytable(page)).toBe(before);
    await preview.click();

    // Elsewhere the strip says where the preview is.
    await bar(page).getByRole("button", { name: "Collapse" }).click();
    await page.getByRole("button", { name: "Symbols", exact: true }).click();
    await expect(strip(page)).toContainText("on Game › Paytable");
    await strip(page).getByRole("button", { name: "Show" }).click();
    await expect(proposedCells(page).first()).toBeVisible();

    // An edit of one's own leaves the proposal behind.
    await setAward(page, "Bell, 4 matches", "12");
    await expect(strip(page)).toContainText("Preview paused");
    await expect(proposedCells(page)).toHaveCount(0);
    await expect(bar(page).getByText(/^Out of date:/u)).toBeVisible();
    await strip(page).getByRole("button", { name: "Recalculate" }).click();
    await expect(proposedCells(page).first()).toBeVisible();

    // Cancelling the warning leaves the game and the proposal as they were.
    await strip(page).getByRole("button", { name: "Apply" }).click();
    await atRisk(page).getByRole("button", { name: "Cancel" }).click();
    await expect(proposedCells(page).first()).toBeVisible();
    await strip(page).getByRole("button", { name: "Apply" }).click();
    await atRisk(page).getByRole("button", { name: "Apply anyway" }).click();
    await expect(strip(page)).toHaveCount(0);
    await expect(proposedCells(page)).toHaveCount(0);
    await expect(cell(page, "Bell, 4 matches")).toHaveAccessibleName(/12×/u);
    await expect(page.locator("[data-changed]").first()).toBeVisible();
    // The rebalance leaves no row out of order around the new lock.
    await expect(page.getByText(/rows? needs? attention/u)).toHaveCount(0);

    // One undo step: the earlier edit stays.
    await undoDraft(page);
    await expect(cell(page, "Bell, 4 matches")).toHaveAccessibleName(/12×/u);
    await expect(page.locator("[data-changed]")).toHaveCount(0);
    await undoDraft(page);
    expect(await paytable(page)).toBe(before);
  });

  test("previews new targets, applies them and hands over to Optimize", async ({
    page,
  }) => {
    await openFreeSpins(page);
    await answerHere(page);
    await ask(page, lower);

    const proposal = bar(page).getByRole("article", { name: "Proposal" });
    await expect(proposal.getByText("Feasible")).toBeVisible();
    await proposal.getByRole("button", { name: "Preview in Targets" }).click();
    await expect(
      page.getByRole("heading", { name: "Planned payout mix" }),
    ).toBeVisible();
    await expect(page.locator(".studio-payout-offer").first()).toBeVisible();

    await proposal.getByRole("button", { name: "Apply" }).click();
    await atRisk(page).getByRole("button", { name: "Apply anyway" }).click();
    await expect(page.locator(".studio-payout-offer")).toHaveCount(0);
    await bar(page)
      .getByRole("button", { name: "Run Optimize until 94%" })
      .click();
    await expect(
      page.getByRole("radio", { name: /Until target/u }),
    ).toBeChecked();
    // Nothing started.
    await expect(
      page.getByRole("button", { name: /^(Run|Start|Optimize)\b.*/u }).first(),
    ).toBeEnabled();
    await expect(page.getByRole("button", { name: /Stop/u })).toHaveCount(0);
  });

  test("offers a rebalance after an exact edit, without the model", async ({
    page,
  }) => {
    await openOrchard(page);
    let sent = 0;
    await page.route("**/api/studio/chat", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent += 1;
      return route.fulfill({
        json: {
          version: 1,
          status: "reply",
          source: "recorded",
          reply: JSON.stringify({
            reply: {
              kind: "edit",
              edits: [{ symbol: "s1", count: 5, award: "10", mode: null }],
            },
          }),
          model: null,
          cost: null,
        },
      });
    });
    await ask(page, "make 5 cherries pay 10x");
    await bar(page).getByRole("button", { name: "Rebalance to 96%" }).click();

    const proposal = bar(page).getByRole("article", { name: "Proposal" });
    await expect(proposal.getByText("Rebalance to 96%")).toBeVisible();
    await expect(cell(page, "Cherry, 5 matches")).toHaveAccessibleName(/10×/u);
    expect(sent).toBe(1);
    await proposal.getByRole("button", { name: "Discard" }).click();
    await expect(bar(page).getByText(/^Discarded/u)).toBeVisible();
  });

  test("lists a lock, and offers follow-ups only while a change is in effect", async ({
    page,
  }) => {
    await openOrchard(page);
    let award = "1";
    await answerFive(page, () => award);
    await ask(page, "make 5 cherries pay 1x?");

    const proposal = bar(page).getByRole("article", { name: "Proposal" });
    await expect(proposal.getByText("Lock 5 × Cherry at 1×")).toBeVisible();
    await expect(proposal.getByText("1 award locked")).toBeVisible();
    await proposal.getByRole("button", { name: "Preview in paytable" }).click();
    await expect(cell(page, "Cherry, 5 matches")).toHaveAccessibleName(
      /proposed 1× · locked, not applied/u,
    );
    await proposal.getByRole("button", { name: "Apply" }).click();
    await atRisk(page).getByRole("button", { name: "Apply anyway" }).click();
    await expect(cell(page, "Cherry, 5 matches")).toHaveAccessibleName(
      /Locked/u,
    );

    // Applying steps back to the bar; the full card is in the conversation.
    await bar(page)
      .getByRole("button", { name: /^Conversation/u })
      .click();
    const applied = bar(page);
    const optimize = (target: string) =>
      applied.getByRole("button", { name: `Run Optimize until ${target}` });
    await expect(optimize("96%")).toBeVisible();
    await applied.getByRole("button", { name: "Undo" }).click();
    await expect(optimize("96%")).toHaveCount(0);
    await applied.getByRole("button", { name: "Redo" }).click();
    await expect(optimize("96%")).toBeVisible();

    // The button names the target it acts on, which has since changed.
    await page.getByRole("button", { name: "Targets", exact: true }).click();
    await page
      .getByRole("group", { name: "Target RTP presets" })
      .getByRole("button", { name: "94%" })
      .click();
    await expect(optimize("94%")).toBeVisible();
    await expect(optimize("96%")).toHaveCount(0);

    // An exact edit's note and its offer follow Undo and Redo too.
    award = "10";
    await field(page).fill("make 5 cherries pay 10x");
    await field(page).press("Enter");
    const rebalance = bar(page).getByRole("button", {
      name: "Rebalance to 94%",
    });
    const note = bar(page).getByText(/fitted to your 94% target/u);
    for (const collapsed of [false, true]) {
      if (collapsed)
        await bar(page).getByRole("button", { name: "Collapse" }).click();
      await expect(rebalance.last()).toBeVisible();
      await bar(page).getByRole("button", { name: "Undo" }).last().click();
      await expect(rebalance).toHaveCount(0);
      await expect(note).toHaveCount(0);
      await bar(page).getByRole("button", { name: "Redo" }).last().click();
      await expect(rebalance.last()).toBeVisible();
    }
  });

  test("keeps a preview out of a save and out of another game", async ({
    page,
  }) => {
    await openFreeSpins(page);
    await answerHere(page);
    const before = await paytable(page);
    const previews = bar(page).getByRole("button", {
      name: "Preview in paytable",
    });
    await ask(page, vague);
    await previews.click();
    await expect(proposedCells(page).first()).toBeVisible();

    await saveDraft(page, "Chat preview");
    await page.reload();
    await page.getByRole("button", { name: "Paytable", exact: true }).click();
    await expect(strip(page)).toHaveCount(0);
    expect(await paytable(page)).toBe(before);

    // The restored proposal stays in the conversation alongside the new one.
    await askButton(page).click();
    await expect(previews).toHaveCount(1);
    await field(page).fill(vague);
    await field(page).press("Enter");
    await expect(previews).toHaveCount(2);
    await previews.last().click();
    await expect(previews.last()).toHaveAttribute("aria-pressed", "true");
    await expect(proposedCells(page).first()).toBeVisible();
    await page.getByRole("button", { name: "Emotiona Studio home" }).click();
    await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
    const discard = page.getByRole("button", { name: "Discard and open" });
    if (await discard.isVisible()) await discard.click();
    await page.getByRole("button", { name: "Paytable", exact: true }).click();
    await expect(strip(page)).toHaveCount(0);
    await expect(proposedCells(page)).toHaveCount(0);
  });
});

test.describe("on a phone", { tag: "@phone" }, () => {
  test("previews under the sheet and applies from the strip", async ({
    page,
  }) => {
    // The plain starter can change volatility too.
    await openOrchard(page);
    await ask(page, vague);
    const proposal = sheet(page).getByRole("article", { name: "Proposal" });
    await expect(proposal).toBeVisible();

    await proposal.getByRole("button", { name: "Preview in paytable" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(proposedCells(page).first()).toBeVisible();
    await expect(bar(page).getByText(/^Previewing:/u)).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await strip(page).getByRole("button", { name: "Apply" }).click();
    await atRisk(page).getByRole("button", { name: "Apply anyway" }).click();
    await expect(strip(page)).toHaveCount(0);
    await expect(bar(page).getByText(/^Applied:/u)).toBeVisible();
    await bar(page).getByRole("button", { name: "Undo" }).click();
    await expect(page.locator("[data-changed]")).toHaveCount(0);
  });
});
