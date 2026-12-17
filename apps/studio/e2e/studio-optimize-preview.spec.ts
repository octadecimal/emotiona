import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  expectUndoDisabled,
  isPhoneViewport,
  openStage,
  openUtilityPanel,
  utilityPanel,
} from "./studio-panels";

async function openOptimizeScope(page: Page) {
  const scope = page.getByRole("combobox", { name: "Search scope" });
  if (await scope.isVisible()) return;
  const editScope = page.getByRole("button", {
    name: "Edit search scope",
    exact: true,
  });
  if (await editScope.isVisible()) {
    await editScope.click();
    return;
  }
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Priorities", exact: true }).click();
}

async function openCandidateInspector(page: Page) {
  const changes = page.getByRole("region", {
    name: "Candidate changes",
    exact: true,
  });
  if (await changes.isVisible()) return;
  if (isPhoneViewport(page)) {
    await closePhonePanelSheet(page);
    await page.getByRole("button", { name: /^Panels(?:,|$)/u }).click();
    await page
      .getByRole("dialog", { name: "Panels" })
      .getByRole("button", { name: /^Inspector(?:\s|$)/u })
      .click();
  }
}

async function openDraft(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start 5×3 Lines" }).click();
}

test("fits a short locked reel within its length and stack constraints", async ({
  page,
}) => {
  await openDraft(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Reels").click();
  const bank = page.getByRole("group", { name: "Reel bank" });
  await bank
    .getByRole("button", { name: /Reel 1, stop 1, Cherry,.*wrap/u })
    .first()
    .click();
  await button("Lock stop").click();
  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Configure lengths", { exact: true }).click();
  await inspector.getByLabel("Reel 1 length", { exact: true }).fill("4");
  await inspector
    .getByRole("button", { name: "Apply lengths", exact: true })
    .click();
  await inspector.getByLabel("Minimum length", { exact: true }).fill("4");
  await inspector.getByLabel("Maximum length", { exact: true }).fill("5");
  await inspector
    .getByRole("button", { name: "Apply constraints", exact: true })
    .click();
  await inspector.getByText("Weights and arrangement", { exact: true }).click();
  await inspector.getByLabel("Arrangement symbol").selectOption("cherry");
  await inspector.getByLabel("Maximum stack").fill("1");
  await inspector
    .getByRole("button", { name: "Regenerate unlocked stops", exact: true })
    .click();
  await closePhonePanelSheet(page);
  await expect(
    bank.getByRole("button", { name: "Reel 1, 4 stops" }),
  ).toBeVisible();

  await openUtilityPanel(page, "Inspector");
  await button("Fit arrangement").click();
  await openOptimizeScope(page);
  await page.getByLabel("Required exact payout").selectOption("0");
  await closePhonePanelSheet(page);
  await button("Run comparison").click();
  await expect(
    page.getByText(/sampled complete rounds using the same seeds/u),
  ).toBeVisible();
  await button("Candidate 1").click();
  await expect(page.getByText(/4 → 5 stops/u)).toBeVisible();
  await expect(
    page.getByText("Required payout · 0× must appear in the sample."),
  ).toBeVisible();
  await openOptimizeScope(page);
  await page.getByLabel("Priority preset").selectOption("hit");
  await closePhonePanelSheet(page);
  await expect(button("Candidate 1")).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("Required payout · 0× must appear in the sample."),
  ).toBeVisible();
  await button("Candidate 1").click();
  await button("Apply candidate").click();
  await closePhonePanelSheet(page);
  await openStage(page, "Game");
  await expect(
    bank.getByRole("button", { name: "Reel 1, 5 stops" }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", { name: "Reel 2, 10 stops" }),
  ).toBeVisible();
  await expect(
    bank.getByRole("button", { name: /Reel 1, stop 1, Cherry/u }).first(),
  ).toBeVisible();
  await openStage(page, "Optimize");
  await button("Undo fit").click();
  await openStage(page, "Game");
  await expect(
    bank.getByRole("button", { name: "Reel 1, 4 stops" }),
  ).toBeVisible();
});

test("gives advice for an unavailable feature scope and fits an explicit Free Spins override", async ({
  page,
}) => {
  await openDraft(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const featureNode = page
    .getByRole("group", { name: "Feature flow" })
    .getByRole("button", { name: /^Free Spins/ });
  await openStage(page, "Optimize");
  await openOptimizeScope(page);
  const scope = page.getByLabel("Search scope");
  await scope.selectOption("feature");
  await closePhonePanelSheet(page);
  await expect(
    page.getByText(/override its source with cell weights in Features/u),
  ).toBeVisible();
  await expect(button("Run comparison")).toBeDisabled();
  await expect(button("Apply candidate")).toHaveCount(0);
  await openStage(page, "Game");
  await button("Features").click();
  await button("Enable Free Spins").click();
  await button("Rules").click();
  await page
    .getByRole("list", { name: "Ordered feature rules" })
    .getByRole("button", { name: /Retrigger/ })
    .click();
  const retriggerInspector = await openUtilityPanel(page, "Inspector");
  await retriggerInspector.getByText("Custom values", { exact: true }).click();
  await retriggerInspector
    .getByLabel("Retrigger threshold", { exact: true })
    .fill("15");
  await retriggerInspector
    .getByRole("button", { name: "Apply custom values" })
    .click();
  await closePhonePanelSheet(page);
  await button("Flow").click();
  await featureNode.click();
  const featureInspector = await openUtilityPanel(page, "Inspector");
  await featureInspector
    .getByRole("button", { name: "Override with cell weights" })
    .click();
  const weight = featureInspector.getByLabel("Cherry", { exact: true });
  const initial = await weight.inputValue();
  await closePhonePanelSheet(page);
  await openStage(page, "Optimize");
  await openOptimizeScope(page);
  await page.getByLabel("Symbol weight").selectOption("cherry");
  await closePhonePanelSheet(page);
  await button("Run comparison").click();
  await expect(
    page.getByText(/sampled complete rounds using the same seeds/u),
  ).toBeVisible();
  await openCandidateInspector(page);
  await expect(page.getByText("Cherry · Free Spins cell weight")).toBeVisible();
  await button("Apply candidate").click();
  await closePhonePanelSheet(page);
  await openStage(page, "Game");
  await featureNode.click();
  await expect(weight).not.toHaveValue(initial);
  await closePhonePanelSheet(page);
  await openStage(page, "Optimize");
  await button("Undo fit").click();
  await openStage(page, "Game");
  await featureNode.click();
  await expect(weight).toHaveValue(initial);
  await closePhonePanelSheet(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("reranks real eligible fits without another job or draft edit", async ({
  page,
}) => {
  let jobs = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/generation/jobs"
    )
      jobs += 1;
  });
  // Hold the sampled stop tuples steady while exercising the real optimizer.
  await page.route("**/api/generation/jobs", async (route) => {
    const body = route.request().postData();
    if (!body) throw new Error("Missing fit request.");
    await route.continue({
      postData: body.replace(
        /"sampleSeed":\[[\d,]+\]/u,
        '"sampleSeed":[' + Array<number>(32).fill(7).join(",") + "]",
      ),
    });
  });
  await openDraft(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await openStage(page, "Optimize");
  await button("Run comparison").click();
  const ranked = page.getByRole("region", { name: "Ranked candidates" });
  const rows = ranked
    .getByRole("row")
    .filter({ has: page.getByRole("button") });
  await expect(rows.first()).toBeVisible();
  const evidence = () =>
    rows.evaluateAll((entries) =>
      entries
        .map((row) =>
          Array.from(row.children, (cell) => cell.textContent).slice(0, 4),
        )
        .sort(),
    );
  const original = await evidence();
  await openCandidateInspector(page);
  await expect(page.getByText(/5 percentage points/u)).toBeVisible();
  await closePhonePanelSheet(page);

  const order = () =>
    ranked.getByRole("button", { name: /Candidate (7|49)$/u });
  await expect(order()).toHaveText(["Candidate 49", "Candidate 7"]);

  await openOptimizeScope(page);
  await page.getByLabel("Priority preset").selectOption("edits");
  await closePhonePanelSheet(page);
  await expect(order()).toHaveText(["Candidate 7", "Candidate 49"]);
  await button("Candidate 49").click();
  await openOptimizeScope(page);
  await page.getByLabel("Priority preset").selectOption("rtp");
  await closePhonePanelSheet(page);
  await expect(order()).toHaveText(["Candidate 49", "Candidate 7"]);
  await expect(button("Candidate 49")).toHaveAttribute("aria-pressed", "true");
  await openOptimizeScope(page);
  await button("Advanced").click();
  const goals = [
    "RTP accuracy",
    "Hit rate accuracy",
    "Fewer edits",
    "Outcome diversity",
  ];
  for (const goal of goals)
    await page.getByLabel(goal, { exact: true }).fill("0");
  await expect(page.getByRole("alert")).toHaveText(
    "Give at least one objective a weight.",
  );
  await expect(button("Compare fits")).toBeDisabled();
  if (!isPhoneViewport(page)) {
    await expect(button("Run comparison")).toBeDisabled();
  }
  await page.getByLabel("Outcome diversity", { exact: true }).fill("73");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(button("Compare fits")).toBeEnabled();
  await closePhonePanelSheet(page);
  await expect(button("Run comparison")).toBeEnabled();
  expect(await evidence()).toEqual(original);
  await button("Candidate 49").click();
  await expect(button("Apply candidate")).toBeEnabled();
  await openOptimizeScope(page);
  await button("Basic").click();
  await expect(page.getByLabel("Priority preset")).toHaveValue("custom");
  await page.getByLabel("Priority preset").selectOption("rtp");
  await page.getByLabel("Priority preset").selectOption("custom");
  await button("Advanced").click();
  await expect(
    page.getByLabel("Outcome diversity", { exact: true }),
  ).toHaveValue("73");
  await closePhonePanelSheet(page);
  expect(jobs).toBe(1);
  await expectUndoDisabled(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("checks a real reel fit and restores the original strip with one undo", async ({
  page,
}) => {
  await openDraft(page);
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const bank = page.getByRole("group", { name: "Reel bank" });
  await bank
    .getByRole("button", { name: /Reel 1, stop 1,.*wrap/u })
    .first()
    .click();
  await closePhonePanelSheet(page);
  const original = await bank
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label")),
    );
  await openUtilityPanel(page, "Inspector");
  await page.getByRole("button", { name: "Fit this reel" }).click();
  await expect(
    page.getByRole("heading", { name: "Fit natural odds" }),
  ).toBeVisible();
  await expect(page.getByText("Reel 1 counts", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(
    page.getByRole("heading", { name: "Compare candidates" }),
  ).toBeVisible();
  await expect(page.getByText(/128 shared sampled stop tuples/u)).toBeVisible();
  await openCandidateInspector(page);
  await expect(page.getByText(/Reel 1 will be rebuilt/u)).toBeVisible();
  await page.getByRole("button", { name: "Apply candidate" }).click();
  await closePhonePanelSheet(page);
  await expect(page.getByText("Candidate applied to the draft.")).toBeVisible();
  await openOptimizeScope(page);
  await page.getByRole("button", { name: "Change scope" }).click();
  await closePhonePanelSheet(page);
  await page.getByRole("button", { name: "Undo fit" }).click();
  await openStage(page, "Game");
  await expect(bank).toBeVisible();
  expect(
    await bank
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      ),
  ).toEqual(original);
  await expectUndoDisabled(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("returns to the active search from a local scope and requires explicit cancel", async ({
  page,
}) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/generation/jobs", async (route) => {
    await hold;
    await route.continue();
  });
  try {
    await openDraft(page);
    await page.getByRole("button", { name: "Paytable", exact: true }).click();
    const paytableInspector = await openUtilityPanel(page, "Inspector");
    await paytableInspector
      .getByRole("button", { name: "Fit this paytable row" })
      .click();
    const submitted = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/generation/jobs",
    );
    await page.getByRole("button", { name: "Run comparison" }).click();
    await submitted;

    await openStage(page, "Game");
    await page.getByRole("button", { name: "Reels", exact: true }).click();
    await page
      .getByRole("group", { name: "Reel bank" })
      .getByRole("button", { name: /Reel 1, stop 1,.*wrap/u })
      .first()
      .click();
    await page.getByRole("button", { name: "View active search" }).click();
    await expect(
      page.getByText("Cherry awards", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel search" }).click();
    await expect(page.getByText("Search cancelled.")).toBeVisible();

    const cancellation = page.waitForResponse((response) =>
      /\/api\/generation\/jobs\/[a-f0-9]+\/cancel$/u.test(response.url()),
    );
    release();
    await cancellation;
  } finally {
    release();
  }
});

test("scopes a comparison to the paytable row and can return to the same targets", async ({
  page,
}) => {
  await openDraft(page);
  await page.getByRole("button", { name: "Paytable", exact: true }).click();
  const paytableInspector = await openUtilityPanel(page, "Inspector");
  await paytableInspector
    .getByRole("button", { name: "Fit this paytable row" })
    .click();
  await expect(page.getByText("Cherry awards", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(
    page.getByRole("heading", { name: "Compare candidates" }),
  ).toBeVisible();
  const comparison = page.getByRole("region", {
    name: "Candidate comparison",
    exact: true,
  });
  await expect(comparison.getByText("96%", { exact: true })).toBeVisible();
  await openCandidateInspector(page);
  const changes = page.getByRole("region", {
    name: "Candidate changes",
    exact: true,
  });
  await expect(
    changes.getByText(/Cherry · [345] matches/u).first(),
  ).toBeVisible();
  await expect(changes.getByText(/will be rebuilt/u)).toHaveCount(0);
  await page.getByRole("button", { name: "Apply candidate" }).click();
  await closePhonePanelSheet(page);
  await openStage(page, "Targets");
  await expect(page.getByText("96%", { exact: true }).first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("protects applied reel limits and explains the cyclic source requirement", async ({
  page,
}) => {
  await openDraft(page);
  const stage = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await stage("Reels").click();
  await page
    .getByRole("group", { name: "Reel bank" })
    .getByRole("button", { name: /Reel 1, stop 1,.*wrap/u })
    .first()
    .click();
  await stage("Fit this reel").click();
  await openStage(page, "Game");
  await stage("Reels").click();
  const inspector = await openUtilityPanel(page, "Inspector");
  await inspector.getByText("Weights and arrangement", { exact: true }).click();
  const frequencies = inspector.getByRole("group", {
    name: "Reel 1 frequencies",
  });
  await frequencies.getByLabel("Arrangement symbol").selectOption("seven");
  await frequencies.getByLabel("Maximum in 3 visible rows").fill("1");
  await frequencies
    .getByRole("button", { name: "Regenerate unlocked stops" })
    .click();
  await expect(stage("Fit this reel")).toBeDisabled();
  await expect(
    page.getByText(/This reel has applied arrangement limits/u),
  ).toBeVisible();
  await closePhonePanelSheet(page);

  await openStage(page, "Optimize");
  await expect(stage("Run comparison")).toBeDisabled();
  await expect(
    page.getByText(/arrangement limits exclude reel 1 from count changes/u),
  ).toBeVisible();
  await openOptimizeScope(page);
  await stage("Change scope").click();
  await page.getByRole("checkbox", { name: "Reel counts" }).check();
  const reels = page.getByRole("combobox", { name: "Reels", exact: true });
  await expect(reels.getByRole("option", { name: "Reel 1" })).toBeDisabled();
  await expect(reels.getByRole("option", { name: "Reel 2" })).toBeEnabled();
  await reels.selectOption("");
  await closePhonePanelSheet(page);
  await expect(stage("Run comparison")).toBeEnabled();
  await expect(
    page.getByText(/arrangement limits exclude reel 1 from count changes/u),
  ).toBeVisible();

  await openStage(page, "Game");
  await stage("Reels").click();
  const reelsInspector = await openUtilityPanel(page, "Inspector");
  if (!(await frequencies.isVisible()))
    await reelsInspector
      .getByText("Weights and arrangement", { exact: true })
      .click();
  await frequencies
    .getByRole("button", { name: "Clear arrangement limits" })
    .click();
  await expect(stage("Fit this reel")).toBeEnabled();
  const source = reelsInspector.getByLabel("Draw source");
  if (!(await source.isVisible()))
    await reelsInspector.getByText("Draw source", { exact: true }).click();
  await source.selectOption("independent");
  await closePhonePanelSheet(page);
  await openStage(page, "Optimize");
  await expect(stage("Run comparison")).toBeDisabled();
  await expect(
    page.getByText(/switch Draw source to Cyclic reel strips/u),
  ).toBeVisible();
});

test("discards an active search when win rules are applied and restores fitting for classic cyclic wins", async ({
  page,
}) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/generation/jobs", async (route) => {
    await hold;
    await route.continue();
  });
  try {
    await openDraft(page);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const run = button("Run comparison");
    const rulesText = /Fitting requires classic line wins/u;
    const rulesHelp = page
      .getByRole("region", { name: "Fit natural odds" })
      .getByText(rulesText);
    await button("Paytable").click();
    const paytableInspector = await openUtilityPanel(page, "Inspector");
    await paytableInspector
      .getByRole("button", { name: "Fit this paytable row", exact: true })
      .click();
    const submitted = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/generation/jobs",
    );
    await run.click();
    await submitted;

    await openStage(page, "Game");
    await button("Win Rules").click();
    await page.getByText("Configure win rules", { exact: true }).click();
    await button("Apply win rules").click();
    await expect(button("Restore classic line wins")).toBeVisible();
    const cancellation = page.waitForResponse((response) =>
      /\/api\/generation\/jobs\/[a-f0-9]+\/cancel$/u.test(response.url()),
    );
    release();
    await cancellation;

    await openStage(page, "Optimize");
    await expect(run).toBeDisabled();
    await expect(rulesHelp).toBeVisible();
    await expect(
      page.getByText(/previous comparison no longer matches/u),
    ).toBeVisible();
    await expect(button("Apply candidate")).toHaveCount(0);

    await openStage(page, "Game");
    await button("Reels").click();
    await page
      .getByRole("group", { name: "Reel bank" })
      .getByRole("button", { name: /Reel 1, stop 1,.*wrap/u })
      .first()
      .click();
    await expect(button("Fit this reel")).toBeDisabled();
    await expect(
      utilityPanel(page, "Inspector").getByText(rulesText),
    ).toBeVisible();
    await closePhonePanelSheet(page);
    await button("Paytable").click();
    const paytablePanel = await openUtilityPanel(page, "Inspector");
    await expect(
      paytablePanel.getByRole("button", {
        name: "Fit this paytable row",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(paytablePanel.getByText(rulesText)).toBeVisible();
    await closePhonePanelSheet(page);

    await button("Reels").click();
    const reelsPanel = await openUtilityPanel(page, "Inspector");
    const source = reelsPanel.getByLabel("Draw source");
    if (!(await source.isVisible()))
      await reelsPanel.getByText("Draw source", { exact: true }).click();
    await source.selectOption("independent");
    await closePhonePanelSheet(page);
    const weight = page
      .getByRole("group", { name: "Independent weights" })
      .getByLabel("Diamond weight");
    await weight.fill("17");
    await button("Apply weights").click();
    await button("Paytable").click();
    const independentPaytablePanel = await openUtilityPanel(page, "Inspector");
    await expect(
      independentPaytablePanel.getByRole("button", {
        name: "Fit this paytable row",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(independentPaytablePanel.getByText(rulesText)).toBeVisible();
    await closePhonePanelSheet(page);
    await openStage(page, "Optimize");
    await expect(run).toBeDisabled();
    await expect(rulesHelp).toBeVisible();
    await expect(rulesHelp).toContainText(/switch Draw source/u);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    await openStage(page, "Game");
    await button("Win Rules").click();
    const restore = button("Restore classic line wins");
    if (!(await restore.isVisible()))
      await page.getByText("Configure win rules", { exact: true }).click();
    await restore.click();
    await openStage(page, "Optimize");
    await expect(run).toBeDisabled();
    await expect(rulesHelp).toHaveCount(0);
    await expect(
      page.getByText(/switch Draw source to Cyclic reel strips/u),
    ).toBeVisible();

    await openStage(page, "Game");
    await button("Reels").click();
    await expect(weight).toHaveValue("17");
    const returnPanel = await openUtilityPanel(page, "Inspector");
    const returnSource = returnPanel.getByLabel("Draw source");
    if (!(await returnSource.isVisible()))
      await returnPanel.getByText("Draw source", { exact: true }).click();
    await returnSource.selectOption("cyclic");
    await closePhonePanelSheet(page);
    await openStage(page, "Optimize");
    await expect(run).toBeEnabled();
  } finally {
    release();
  }
});
