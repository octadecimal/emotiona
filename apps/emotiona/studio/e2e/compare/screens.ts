import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  closePhonePanelSheet,
  isPhoneViewport,
  openAccountMenu,
  openDraftMenu,
  openSavedHistory,
  openStage,
  openUtilityPanel,
  saveDraft,
  selectSweepSetting,
  utilityPanel,
} from "../studio-panels.ts";

export const widths = [1440, 390] as const;
export type Width = (typeof widths)[number];

export interface Screen {
  readonly name: string;
  /** Who is signed in. */
  readonly as: "member" | "root" | "nobody";
  readonly path: string;
  /** Both widths unless it says otherwise. */
  readonly widths?: readonly Width[];
  readonly prepare?: (page: Page) => Promise<void>;
  /** The steps from `path` to the screen. */
  readonly open?: (page: Page) => Promise<void>;
  /** What must be visible before the picture is taken. */
  readonly shows: (page: Page) => Locator;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

const heading = (name: string) => (page: Page) =>
  page.getByRole("heading", { name, exact: true });

/** A text inside the phone's inspector sheet. */
const inSheet = (text: string) => (page: Page) =>
  page.getByRole("dialog").getByText(text).first();

/**
 * The line Home shows once it has counted the saved games. "Your games" is up
 * before that, over a taller loading list.
 */
const emptyHome = (page: Page) => page.getByText(/^No saved games yet/u);

async function newGame(page: Page) {
  await button(page, "Start Pocket Lines").click();
  await expect(heading("Game overview")(page)).toBeVisible();
}

const stage = (name: string) => async (page: Page) => {
  await newGame(page);
  if (name !== "Game") await openStage(page, name);
};

async function search(page: Page, repeat = false) {
  let start = button(page, "Start search");
  if (repeat) {
    const again = button(page, "Search again");
    if (await again.isVisible()) {
      start = again;
    } else {
      await page
        .getByRole("region", { name: "Live search" })
        .getByRole("button", { name: "Budget", exact: true })
        .click();
    }
  }
  const submitted = page.waitForResponse(
    (reply) =>
      new URL(reply.url()).pathname === "/api/generation/jobs" &&
      reply.request().method() === "POST",
  );
  await start.click();
  const reply = await submitted;
  expect(reply.ok()).toBe(true);
  await closePhonePanelSheet(page);
  await expect(page.getByText("Search complete").first()).toBeVisible({
    timeout: 120_000,
  });
  await button(page, "Analyze result").first().click();
  await expect(heading("Payout ranges")(page)).toBeVisible();
}

/** Searches for a result and selects it, which Analyze and Export need. */
const withResult = (name: "Analyze" | "Export") => async (page: Page) => {
  await stage("Generate")(page);
  await search(page);
  if (name !== "Analyze") await openStage(page, name);
};

async function openAnalysisView(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Analysis views" })
    .getByRole("button", { name, exact: true })
    .click();
}

const section =
  (area: "Analysis" | "Export", name: string) => async (page: Page) => {
    await withResult(area === "Analysis" ? "Analyze" : "Export")(page);
    await page
      .getByRole("navigation", { name: `${area} views` })
      .getByRole("button", { name, exact: true })
      .click();
  };

const overviewInspector = (name: string) => async (page: Page) => {
  await withResult("Analyze")(page);
  await openUtilityPanel(page, "Inspector");
  await utilityPanel(page, "Range inspector")
    .getByRole("tab", { name })
    .click();
};

const accounts = (page: Page) => button(page, "Accounts").click();

async function compareRuns(page: Page, tab: "Differences" | "Provenance") {
  await withResult("Analyze")(page);
  await openStage(page, "Generate");
  await search(page, true);
  await openAnalysisView(page, "Compare runs");
  const other = page.getByLabel("Other run", { exact: true });
  await expect(other).toBeEnabled();
  await other.selectOption({ index: 1 });
  await button(page, "Compare").click();
  await expect(heading("Where return changed")(page)).toBeVisible();
  await openUtilityPanel(page, "Inspector");
  await utilityPanel(page, "Compare Runs")
    .getByRole("tab", { name: tab, exact: true })
    .click();
}

async function sampleInspector(
  page: Page,
  view: "Sessions" | "Convergence",
  tab: string,
) {
  await section("Analysis", view)(page);
  const region = page.getByRole("region", { name: view, exact: true });
  await region.getByLabel("Sample seed").fill("1".repeat(64));
  if (view === "Sessions") {
    await region.getByLabel("Rounds per session").selectOption("10");
  } else {
    await region.getByLabel("Maximum sample size").selectOption("1000");
  }
  await button(page, "Run sample").click();
  await region
    .getByRole("button", {
      name: view === "Sessions" ? /^Lowest/u : /^100 rounds/u,
    })
    .click();
  await openUtilityPanel(page, "Inspector");
  await utilityPanel(
    page,
    view === "Sessions" ? "Session replay" : "Convergence",
  )
    .getByRole("tab", { name: tab, exact: true })
    .click();
}

/**
 * A stage as it opens, which on a wide screen includes its inspector, and the
 * inspector sheet that a phone opens over it.
 */
function stageScreens(
  name: string,
  open: (page: Page) => Promise<void>,
  shows: Screen["shows"],
  inspectorShows: string,
): Screen[] {
  const slug = name.toLowerCase();
  return [
    { name: slug, as: "member", path: "/", open, shows },
    {
      name: `${slug}-inspector`,
      as: "member",
      path: "/",
      widths: [390],
      open: async (page) => {
        await open(page);
        await openUtilityPanel(page, "Inspector");
      },
      shows: inSheet(inspectorShows),
    },
  ];
}

/**
 * Every screen that is compared, at each width. To add one, add an entry: a
 * name for its pictures, who sees it, the way there and what it must show.
 */
export const screens: readonly Screen[] = [
  { name: "home", as: "member", path: "/", shows: emptyHome },
  {
    name: "new-game",
    as: "member",
    path: "/",
    open: async (page) => {
      await expect(emptyHome(page)).toBeVisible({ timeout: 30_000 });
      await button(page, "New game").click();
    },
    shows: (page) => page.getByRole("dialog", { name: "New game" }),
  },
  ...stageScreens(
    "Game",
    stage("Game"),
    heading("Game overview"),
    "Game summary",
  ),
  ...stageScreens(
    "Targets",
    stage("Targets"),
    heading("Planned payout mix"),
    "Bucket 3 of 5",
  ),
  ...stageScreens(
    "Optimize",
    stage("Optimize"),
    heading("Before you run"),
    "Search strategy",
  ),
  ...stageScreens(
    "Generate",
    stage("Generate"),
    heading("Payout buckets"),
    "Search console",
  ),
  ...stageScreens(
    "Analyze",
    withResult("Analyze"),
    heading("Payout ranges"),
    "Range inspector",
  ),
  ...(
    [
      ["distribution", "Distribution", heading("Exact payouts")],
      ["sessions", "Sessions", heading("No sample yet")],
      [
        "symbols-lines",
        "Symbols & lines",
        (page: Page) => page.getByLabel("Breakdown payout"),
      ],
      [
        "features",
        "Features",
        (page: Page) =>
          page.getByRole("region", { name: "Features", exact: true }),
      ],
      ["pool-diversity", "Pool diversity", heading("Variety within payouts")],
      ["convergence", "Convergence", heading("No sample yet")],
      ["compare-runs", "Compare runs", heading("Nothing to compare yet")],
      [
        "parameter-sweep",
        "Parameter sweep",
        (page: Page) => page.getByRole("region", { name: "Parameter Sweep" }),
      ],
    ] as const
  ).map(([slug, label, shows]): Screen => ({
    name: `analyze-${slug}`,
    as: "member",
    path: "/",
    open: section("Analysis", label),
    shows,
  })),
  {
    name: "analyze-payout-inspector",
    as: "member",
    path: "/",
    open: async (page) => {
      await section("Analysis", "Distribution")(page);
      await page
        .getByRole("group", { name: "Exact payouts chart" })
        .getByRole("button")
        .first()
        .click();
      await openUtilityPanel(page, "Inspector");
    },
    shows: (page) =>
      page.getByRole("tabpanel", { name: "Payout", exact: true }),
  },
  {
    name: "analyze-sweep-result",
    as: "member",
    path: "/",
    open: async (page) => {
      await section("Analysis", "Parameter sweep")(page);
      const sweep = page.getByRole("region", { name: "Parameter Sweep" });
      await sweep
        .getByLabel("Parameter", { exact: true })
        .selectOption({ label: "Cherry · 3 matches" });
      await selectSweepSetting(page, sweep, "Seeds per point", "64");
      await sweep
        .getByRole("group", { name: "Points" })
        .getByRole("button", { name: "3", exact: true })
        .click();
      await sweep.getByLabel(/Lower bound/u).fill("0.5");
      await sweep.getByLabel(/Upper bound/u).fill("1.5");
      await button(page, "Run sweep").click();
      await expect(
        sweep.getByText("Sweep finished.", { exact: true }),
      ).toBeVisible({
        timeout: 30_000,
      });
    },
    shows: (page) =>
      page.getByRole("table", { name: "Sensitivity comparison" }),
  },
  ...(["Differences", "Provenance"] as const).map((tab): Screen => ({
    name: `analyze-compare-${tab.toLowerCase()}`,
    as: "member",
    path: "/",
    open: (page) => compareRuns(page, tab),
    shows: (page) => page.getByRole("tabpanel", { name: tab, exact: true }),
  })),
  ...(["Symbol", "Event", "Run details"] as const).map((tab): Screen => ({
    name: `analyze-breakdown-${tab.toLowerCase().replaceAll(" ", "-")}`,
    as: "member",
    path: "/",
    open: async (page) => {
      await section("Analysis", "Symbols & lines")(page);
      await openUtilityPanel(page, "Inspector");
      await page
        .getByRole("tablist", { name: "Breakdown inspector views" })
        .getByRole("tab", { name: tab, exact: true })
        .click();
    },
    shows: (page) => page.getByRole("tabpanel", { name: tab, exact: true }),
  })),
  {
    name: "analyze-run-details",
    as: "member",
    path: "/",
    open: overviewInspector("Run details"),
    shows: (page) => page.getByRole("tabpanel", { name: "Run details" }),
  },
  ...(
    [
      ["session", "Sessions", "Session"],
      ["session-run", "Sessions", "Run details"],
      ["checkpoint", "Convergence", "Checkpoint"],
      ["checkpoint-run", "Convergence", "Run details"],
    ] as const
  ).map(([slug, view, tab]): Screen => ({
    name: `analyze-inspector-${slug}`,
    as: "member",
    path: "/",
    open: (page) => sampleInspector(page, view, tab),
    shows: (page) => page.getByRole("tabpanel", { name: tab, exact: true }),
  })),
  ...stageScreens(
    "Export",
    withResult("Export"),
    (page) => page.getByText("Mandatory checks passed"),
    "Export settings",
  ),
  ...(
    [
      ["package", "Package", heading("Package contents")],
      [
        "par-sheet",
        "PAR sheet",
        (page: Page) => page.getByRole("region", { name: "PAR sheet preview" }),
      ],
      ["round-replay", "Round replay", heading("Event stream")],
    ] as const
  ).map(([slug, label, shows]): Screen => ({
    name: `export-${slug}`,
    as: "member",
    path: "/",
    open: section("Export", label),
    shows,
  })),
  {
    name: "optimize-candidate",
    as: "member",
    path: "/",
    open: async (page) => {
      await stage("Optimize")(page);
      await page.locator('[data-tour="optimize-run"]').click();
      const candidate = page.locator(".studio-fit-row-trigger").first();
      await expect(candidate).toBeVisible({ timeout: 120_000 });
      await candidate.click();
    },
    shows: (page) =>
      page.locator('[data-tour="optimize-apply"]:visible').first(),
  },
  {
    name: "optimize-settings",
    as: "member",
    path: "/",
    open: async (page) => {
      await stage("Optimize")(page);
      if (isPhoneViewport(page)) {
        await page.locator('[data-tour="optimize-priorities-trigger"]').click();
      }
    },
    shows: (page) =>
      page.getByRole("radio", { name: "Step search", exact: true }),
  },
  {
    name: "playtest",
    as: "member",
    path: "/",
    open: async (page) => {
      await newGame(page);
      // The phone's button, or the one in the top bar.
      await button(page, "Playtest")
        .and(page.locator(":visible"))
        .first()
        .click();
    },
    shows: (page) => page.getByRole("button", { name: /^Spin · 1×/u }),
  },
  {
    name: "tour-step",
    as: "member",
    path: "/",
    open: async (page) => {
      await newGame(page);
      if ((page.viewportSize()?.width ?? 0) <= 640) {
        const menu = await openDraftMenu(page);
        await button(page, "Tour").and(menu.getByRole("button")).click();
      } else await button(page, "Tour").click();
      await button(page, "Start Overview tour").click();
    },
    shows: (page) =>
      page
        .locator('[data-tour-card="active"]')
        .filter({ hasText: "Meet the live 5×3 Game overview" }),
  },
  {
    name: "menu",
    as: "member",
    path: "/",
    open: async (page) => {
      await newGame(page);
      await openAccountMenu(page);
    },
    shows: (page) => button(page, "Sign out"),
  },
  {
    name: "saved-history",
    as: "member",
    path: "/",
    open: async (page) => {
      await newGame(page);
      await saveDraft(page);
      await openSavedHistory(page, "Draft steps");
    },
    shows: (page) =>
      page
        .getByRole("dialog", { name: "Saved history" })
        .getByRole("tabpanel", { name: "Draft steps" }),
  },
  {
    name: "accounts",
    as: "root",
    path: "/",
    open: (page) => button(page, "Accounts").click(),
    shows: (page) => button(page, "View studio-member"),
  },
  {
    name: "your-account",
    as: "member",
    path: "/",
    open: (page) => button(page, "Your account").click(),
    shows: (page) => page.getByLabel("Current password"),
  },
  {
    name: "account-add-member",
    as: "root",
    path: "/",
    open: async (page) => {
      await accounts(page);
      await button(page, "Add member").click();
    },
    shows: (page) => page.getByLabel("Initial password"),
  },
  {
    name: "account-detail",
    as: "root",
    path: "/",
    open: async (page) => {
      await accounts(page);
      await button(page, "View studio-member").click();
    },
    shows: (page) => button(page, "Disable studio-member"),
  },
  {
    name: "operations",
    as: "root",
    path: "/",
    open: async (page) => {
      await accounts(page);
      await page.getByRole("tab", { name: "Operations", exact: true }).click();
    },
    shows: heading("Workers & Queue"),
  },
  {
    name: "release-history",
    as: "member",
    path: "/",
    prepare: async (page) => {
      await page.route(
        (url) => url.pathname === "/",
        async (route) => {
          const response = await route.fetch();
          const summary = "Keep the Studio layout consistent";
          const release = JSON.stringify({
            runtimeDigest: "a".repeat(64),
            entries: [
              {
                sha: "1".repeat(40),
                version: "0.18.1",
                date: "2026-12-14",
                summary,
                subjects: [summary],
              },
            ],
          });
          const stamp = `<script id="emotiona-release-history" type="application/json" data-build-kind="preview">${release}</script>`;
          const body = (await response.text()).replace(
            "</head>",
            `${stamp}</head>`,
          );
          await route.fulfill({ response, body });
        },
      );
    },
    open: async (page) => {
      await expect(emptyHome(page)).toBeVisible();
      await page
        .getByRole("button", { name: /changelog/u })
        .first()
        .click();
    },
    shows: (page) =>
      page
        .getByRole("region", { name: "Release history" })
        .getByRole("heading")
        .first(),
  },
  {
    name: "run-keeping",
    as: "member",
    path: "/",
    open: async (page) => {
      await withResult("Analyze")(page);
      await saveDraft(page);
      await openSavedHistory(page, "Runs");
    },
    shows: (page) => page.getByRole("button", { name: /^Keep\b/u }).first(),
  },
  {
    name: "confirm-dialog",
    as: "root",
    path: "/",
    open: async (page) => {
      await button(page, "Accounts").click();
      await button(page, "View studio-member").click();
      await button(page, "Disable studio-member").click();
    },
    shows: (page) =>
      page.getByRole("alertdialog", { name: "Disable studio-member?" }),
  },
  {
    name: "sign-in",
    as: "nobody",
    path: "/sign-in",
    shows: (page) => button(page, "Sign in"),
  },
  {
    name: "sign-in-error",
    as: "nobody",
    path: "/sign-in",
    open: async (page) => {
      await page.getByLabel("Username").fill("studio-member");
      await page.getByLabel("Password").fill("incorrect");
      await button(page, "Sign in").click();
    },
    shows: (page) => page.getByText("The username or password is incorrect."),
  },
  {
    name: "verifier",
    as: "nobody",
    path: "/verify",
    shows: heading("Verify an Emotiona archive"),
  },
  {
    name: "verifier-result",
    as: "nobody",
    path: "/verify",
    open: (page) =>
      page.getByRole("button", { name: /Composed Features/u }).click(),
    shows: heading("Every offline check passed"),
  },
  {
    name: "openrouter-return",
    as: "nobody",
    path: "/connect/openrouter",
    shows: heading("Sign in to connect"),
  },
];

/** One picture for each screen at each of its widths. */
export const shotsOf = (list: readonly Screen[]) =>
  list.flatMap((entry) =>
    (entry.widths ?? widths).map((width) => ({
      screen: entry.name,
      width,
      entry,
    })),
  );
