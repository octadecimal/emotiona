import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  openAccountMenu,
  openDraftMenu,
  openSavedHistory,
  openStage,
  openUtilityPanel,
  saveDraft,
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

/** Searches for a result and selects it, which Analyze and Export need. */
const withResult = (name: "Analyze" | "Export") => async (page: Page) => {
  await stage("Generate")(page);
  await button(page, "Start search").click();
  await expect(page.getByText("Search complete").first()).toBeVisible({
    timeout: 120_000,
  });
  await button(page, "Analyze result").first().click();
  await expect(heading("Payout ranges")(page)).toBeVisible();
  if (name !== "Analyze") await openStage(page, name);
};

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
  ...stageScreens(
    "Export",
    withResult("Export"),
    (page) => page.getByText("Mandatory checks passed"),
    "Export settings",
  ),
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
    name: "verifier",
    as: "nobody",
    path: "/verify",
    shows: heading("Verify an Emotiona archive"),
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
