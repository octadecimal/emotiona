import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  confirmCandidatePayoutWarning,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  redoDraft,
  undoDraft,
  utilityPanel,
  openPayAdvanced,
} from "./studio-panels";
import { openTargetShape, openTargetTool } from "./targets-controls";

async function openSource(page: Page, sourceLabel: string) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your games", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: sourceLabel, exact: true }).click();
}

async function auditPhoneTouchTargetsAndOverflow(
  page: Page,
  expectedMaxWidth: number,
) {
  const result = await page.evaluate(() => {
    const controls = Array.from(
      document.querySelectorAll(
        ".studio-mix-vol-card button, .studio-mix-vol-card input, .studio-synth-card button, .studio-synth-card summary",
      ),
    ).filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const under44 = controls
      .map((el) => ({
        label: (
          el.textContent?.trim() ||
          el.getAttribute("aria-label") ||
          el.tagName
        ).slice(0, 40),
        height: Math.round(el.getBoundingClientRect().height),
      }))
      .filter((item) => item.height < 44);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      under44,
    };
  });
  expect(result.scrollWidth).toBeLessThanOrEqual(expectedMaxWidth);
  expect(result.scrollWidth).toBeLessThanOrEqual(result.innerWidth);
  expect(result.under44).toEqual([]);
}

async function expectPhoneShapeSelection(shape: Locator) {
  for (const name of ["Volatility profiles", "Target RTP presets"]) {
    const options = shape.getByRole("group", { name });
    const selected = options.getByRole("button", { pressed: true });
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveCSS("background-color", "rgb(26, 34, 48)");
    await expect(selected).toHaveCSS("color", "rgb(241, 245, 252)");
    await expect(selected).toHaveCSS("box-shadow", /inset/u);
    const inactive = options.getByRole("button", { pressed: false }).first();
    await expect(inactive).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(inactive).toHaveCSS("box-shadow", "none");
  }
}

async function auditPhoneRangeInspector(inspector: Locator) {
  const result = await inspector
    .locator(".studio-payout-inspector")
    .evaluate((panel) => {
      const controls = [...panel.querySelectorAll("button, input, summary")]
        .filter((element) => element.checkVisibility())
        .map((element) => ({
          label: element.getAttribute("aria-label") ?? element.textContent,
          box: element.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0 && box.height > 0);
      const labels = [
        ...panel.querySelectorAll(
          ".studio-mix-mode button, .studio-mix-expl, .studio-mix-delta small, .studio-mix-changes dt, .studio-mix-changes dd",
        ),
      ];
      return {
        width: panel.clientWidth,
        scrollWidth: panel.scrollWidth,
        under44: controls
          .filter(({ box }) => box.height < 44)
          .map(({ label, box }) => [label, box.height]),
        under12: labels
          .filter(
            (element) =>
              Number.parseFloat(getComputedStyle(element).fontSize) < 12,
          )
          .map((element) => element.textContent),
        overlaps: controls.flatMap(({ label, box }, index) =>
          controls
            .slice(index + 1)
            .filter(
              ({ box: other }) =>
                box.left < other.right &&
                box.right > other.left &&
                box.top < other.bottom &&
                box.bottom > other.top,
            )
            .map(({ label: other }) => [label, other]),
        ),
      };
    });
  expect(result.under44).toEqual([]);
  expect(result.under12).toEqual([]);
  expect(result.overlaps).toEqual([]);
  expect(result.scrollWidth).toBeLessThanOrEqual(result.width);
}

test("applies Volatility Profiles and custom Target RTP with dynamic inspector bounds, stale-selection fallback, Undo/Redo, footer updates, and phone ergonomics", async ({
  page,
}) => {
  await openSource(page, "Quick start");
  const phone = isPhoneViewport(page);

  const volCard = await openTargetShape(page);
  await expect(volCard).toBeVisible();

  const profilesGroup = volCard.getByRole("group", {
    name: "Volatility profiles",
  });
  await expect(
    profilesGroup.getByRole("button", { name: /^Medium/u }),
  ).toHaveAttribute("aria-pressed", "true");

  const railFoot = page.locator(".studio-shell-rail-foot");
  const expectTargetsSummary = async (rtp: string, hits: string) => {
    await expect(
      page.getByTitle(`Balanced · ${rtp} RTP and ${hits} hits`),
    ).toBeVisible();
    if (!phone) {
      await expect(railFoot).toContainText("Target RTP");
      await expect(railFoot).toContainText(rtp);
      await expect(railFoot).toContainText("Hit rate");
      await expect(railFoot).toContainText(hits);
      // The collapsed rail keeps both figures above its toggle. At this width an
      // open inspector may have collapsed the rail already.
      const collapse = page.getByRole("button", { name: "Collapse rail" });
      const open = await collapse.isVisible();
      if (open) await collapse.click();
      for (const text of ["RTP", rtp, "Hit", hits])
        await expect(railFoot).toContainText(text);
      if (open) await page.getByRole("button", { name: "Expand rail" }).click();
    }
  };
  await expectTargetsSummary("96%", "35%");
  if (phone) {
    await expectPhoneShapeSelection(volCard);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectPhoneShapeSelection(volCard);
    await page.setViewportSize({ width: 320, height: 640 });
  }
  await closePhonePanelSheet(page);

  // Select 0.2× exact payout (exists in Medium, absent in Low) to test stale-selection fallback
  await page.getByRole("button", { name: "Below 1×", exact: true }).click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "0.2× payout", exact: true }).click();
  const inspector = utilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name: "0.2× payout" }),
  ).toBeVisible();
  await expect(
    inspector.getByRole("slider", { name: "Adjust chance" }),
  ).toHaveAttribute("max", "35");
  await closePhonePanelSheet(page);

  // Switch to Low volatility (44% hits, preserves 96% RTP)
  if (phone) await openTargetShape(page);
  await profilesGroup.getByRole("button", { name: /^Low/u }).click();
  await expect(
    profilesGroup.getByRole("button", { name: /^Low/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectTargetsSummary("96%", "44%");
  await closePhonePanelSheet(page);

  // Confirm stale 0.2× selection fell back cleanly to 1× to <5× with dynamic max=44 and live rebalancing
  if (phone) await openUtilityPanel(page, "Inspector");
  await expect(
    inspector.getByRole("heading", { name: "1× to <5×" }),
  ).toBeVisible();
  await expect(
    inspector.getByRole("slider", { name: "Adjust chance" }),
  ).toHaveAttribute("max", "44");
  await expect(
    inspector.getByText(/Auto-balance keeps 96% RTP and 44% hits\./u),
  ).toBeVisible();
  if (phone) {
    await auditPhoneRangeInspector(inspector);
    await page.setViewportSize({ width: 390, height: 844 });
    await auditPhoneRangeInspector(inspector);
  }

  const chanceInput = inspector.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await chanceInput.fill("24");
  await chanceInput.press("Enter");
  if (phone) {
    const delta = inspector.locator('dl[aria-label="Changes to mix"]');
    await expect(delta).toBeVisible();
    await auditPhoneRangeInspector(inspector);
    await page.setViewportSize({ width: 320, height: 640 });
    await auditPhoneRangeInspector(inspector);
  }
  await closePhonePanelSheet(page);
  await expect(
    page.getByTitle("Balanced · 96% RTP and 44% hits"),
  ).toBeVisible();
  await undoDraft(page);

  // Custom exact decimal Target RTP (94.5%) + out-of-range validation without mutating draft
  if (phone) await openTargetShape(page);
  else
    await volCard.getByRole("button", { name: "Custom", exact: true }).click();
  const custom = page.getByRole("dialog", {
    name: phone ? "Volatility & Target RTP" : "Custom RTP",
  });
  const customRtp = custom.getByRole("textbox", { name: /Custom RTP/u });
  await customRtp.fill("94.5");
  await custom.getByRole("button", { name: "Apply RTP", exact: true }).click();
  await expectTargetsSummary("94.5%", "44%");

  await customRtp.fill("99.5");
  await customRtp.press("Enter");
  await expect(custom.getByRole("alert")).toContainText(/92%.*98%/u);
  await expectTargetsSummary("94.5%", "44%");

  // Switch to High volatility (25% hits) -> preserves 94.5% RTP and clears stale alert
  if (!phone) await custom.getByRole("button", { name: "Done" }).click();
  await profilesGroup.getByRole("button", { name: /^High/u }).click();
  if (!phone)
    await volCard.getByRole("button", { name: "Custom", exact: true }).click();
  await expect(custom.getByRole("alert")).toHaveCount(0);
  if (!phone) await custom.getByRole("button", { name: "Done" }).click();
  await expect(
    profilesGroup.getByRole("button", { name: /^High/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectTargetsSummary("94.5%", "25%");
  await closePhonePanelSheet(page);

  // Single-gesture Undo restores Low (44% hits), Redo restores High (25% hits)
  await undoDraft(page);
  if (phone) await openTargetShape(page);
  await expect(
    profilesGroup.getByRole("button", { name: /^Low/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectTargetsSummary("94.5%", "44%");
  await closePhonePanelSheet(page);

  await redoDraft(page);
  if (phone) await openTargetShape(page);
  await expect(
    profilesGroup.getByRole("button", { name: /^High/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectTargetsSummary("94.5%", "25%");

  // Viewport overflow and phone touch-target audit (320×640 and 390×844 on phone, 1280 desktop)
  if (phone) {
    await auditPhoneTouchTargetsAndOverflow(page, 320);
    await page.setViewportSize({ width: 390, height: 844 });
    await auditPhoneTouchTargetsAndOverflow(page, 390);
    await page.setViewportSize({ width: 320, height: 640 });
    await closePhonePanelSheet(page);
  } else {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
});

test("previews game synthesis without mutating the draft, applies with Undo/Redo, and preserves locked parameters", async ({
  page,
}) => {
  await openSource(page, "Start 5×3 Lines");
  const phone = isPhoneViewport(page);

  // Lock Seven 5-match (100×) in Game -> Paytable
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await page.getByRole("button", { name: /^Seven, 5 matches, 100×/u }).click();
  const inspector = utilityPanel(page, "Inspector");
  await openPayAdvanced(inspector);
  await inspector.getByLabel("Optimizer control").selectOption("Locked");
  await inspector
    .getByRole("button", { name: "Apply & lock", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await expect(
    page.getByRole("button", { name: /^Seven, 5 matches, 100×, Locked/u }),
  ).toBeVisible();

  // Switch to Targets, choose High volatility, and preview game synthesis
  await openStage(page, "Targets");
  const volCard = await openTargetShape(page);
  await volCard
    .getByRole("group", { name: "Volatility profiles" })
    .getByRole("button", { name: /^High/u })
    .click();
  await closePhonePanelSheet(page);

  await openTargetTool(page, "Synthesize matching game");
  const synthesis = page.getByRole("dialog", {
    name: "Synthesize matching game",
  });
  const synthCard = page.getByRole("region", {
    name: "Math-first game synthesis",
  });

  // Preview opens with Before/After/Target metrics table and expandable diffs
  const metricsTable = synthCard.getByRole("table", {
    name: "Synthesis metrics comparison",
  });
  await expect(metricsTable).toBeVisible();
  await expect(
    metricsTable.getByRole("rowheader", { name: "Natural RTP" }),
  ).toBeVisible();
  await expect(
    metricsTable.getByRole("rowheader", { name: "Hit rate" }),
  ).toBeVisible();
  await expect(
    metricsTable.getByRole("rowheader", { name: "Volatility σ" }),
  ).toBeVisible();

  await expect(synthCard.getByText(/Preserved constraints/u)).toBeVisible();
  await synthCard.locator("details.studio-synth-details summary").click();
  await expect(synthCard.locator(".studio-synth-diffs")).toBeVisible();

  if (phone) {
    await auditPhoneTouchTargetsAndOverflow(page, 320);
  }

  // Navigating away before Apply proves zero mutation occurred during preview
  await synthesis.getByRole("button", { name: "Done" }).click();
  await openStage(page, "Game");
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Cherry, 3 matches, 0\.1×/u }),
  ).toBeVisible();

  // Return to Targets, synthesize, and explicitly Apply
  await openStage(page, "Targets");
  await openTargetTool(page, "Synthesize matching game");
  await synthCard
    .getByRole("button", { name: "Apply synthesized game", exact: true })
    .click();
  await confirmCandidatePayoutWarning(
    page,
    synthCard.getByText(/Synthesized game applied in one undoable step\./u),
  );

  // Confirm locked Seven 5-match (100×) survived synthesis while unlocked awards updated
  await synthesis.getByRole("button", { name: "Done" }).click();
  await openStage(page, "Game");
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Seven, 5 matches, 100×, Locked/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Cherry, 3 matches, 0\.1×/u }),
  ).toHaveCount(0);

  // Undo restores original Cherry 3-match (0.1×) in one step, Redo reapplies synthesized game
  await undoDraft(page);
  await expect(
    page.getByRole("button", { name: /^Cherry, 3 matches, 0\.1×/u }),
  ).toBeVisible();
  await redoDraft(page);
  await expect(
    page.getByRole("button", { name: /^Seven, 5 matches, 100×, Locked/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Cherry, 3 matches, 0\.1×/u }),
  ).toHaveCount(0);
});

test("hands off from Targets to Playtest game (natural-draft live spin) and Optimize to target (Genetic Until target)", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSource(page, "Quick start");
  const phone = isPhoneViewport(page);

  const volCard = await openTargetShape(page);
  await volCard
    .getByRole("group", { name: "Volatility profiles" })
    .getByRole("button", { name: /^High/u })
    .click();
  await closePhonePanelSheet(page);

  await openTargetTool(page, "Synthesize matching game");
  const synthCard = page.getByRole("region", {
    name: "Math-first game synthesis",
  });
  await synthCard
    .getByRole("button", { name: "Apply synthesized game", exact: true })
    .click();
  await confirmCandidatePayoutWarning(
    page,
    synthCard.getByText(/Synthesized game applied in one undoable step\./u),
  );

  // 1. Playtest game handoff -> opens Interactive Playtest on Natural draft and settles a live spin
  await synthCard
    .getByRole("button", { name: "Playtest game", exact: true })
    .click();
  const playtest = page.getByRole("region", {
    name: "Emotiona Studio Interactive Playtest",
  });
  await expect(playtest).toBeVisible();
  await expect(
    playtest.getByRole("button", { name: /^Natural( draft)?$/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await playtest.getByRole("button", { name: "Turbo", exact: true }).click();
  await playtest.getByRole("button", { name: /Spin · 1×/u }).click();
  await expect(playtest.getByText(/Spin #1 settled/u)).toBeVisible();
  await openStage(page, "Targets");

  // 2. Optimize to target handoff -> opens Optimize on Genetic with Until target active and starts cleanly
  await openTargetTool(page, "Optimize to target");
  await expect(page.locator('[data-tour="optimize-card"]')).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Optimization summary" }),
  ).toBeVisible();

  if (phone) {
    await page.locator('[data-tour="optimize-priorities-trigger"]').click();
  }
  const rail = phone
    ? page.getByRole("dialog", { name: "Optimize tuning" })
    : page.getByRole("complementary", { name: "Optimize tuning" });
  await expect(
    rail.getByRole("radio", { name: /Until target/u }),
  ).toHaveAttribute("aria-checked", "true");
  await closePhonePanelSheet(page);

  // Start the real Rust lines-optimizer-v2 GA job and verify it starts cleanly
  const gaRequest = page.waitForRequest(
    (req) =>
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/api/generation/jobs" &&
      (req.postData() ?? "").includes('"driver":"lines-optimizer-v2"'),
  );
  await page.locator('[data-tour="optimize-run"]').click();
  const request = await gaRequest;
  expect(request.postData()).toContain('"targetStop"');
  await expect(page.locator(".opt-target-zone")).toBeVisible();

  // Stop/cancel cleanly so the test finishes promptly without waiting for full convergence
  const cancelBtn = page.getByRole("button", { name: "Cancel", exact: true });
  if (await cancelBtn.isVisible().catch(() => false)) {
    await cancelBtn.click();
  }
});
