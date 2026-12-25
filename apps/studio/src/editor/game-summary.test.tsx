import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { editPay } from "../model/paytable-model";
import type { Stage } from "../model/registry";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";
import { GameSummary } from "./game-summary";

afterEach(() => vi.restoreAllMocks());

function setPhone(phone: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query === phoneMediaQuery && phone,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
}

type GameViewName = Parameters<ReturnType<typeof gameView>["set"]>[0];

function open(
  value: LinesDraft = orchardLines,
  {
    stage = "game",
    mode = "base",
    phone = false,
    view = "Overview",
  }: {
    stage?: Stage;
    mode?: string;
    phone?: boolean;
    view?: GameViewName;
  } = {},
) {
  setPhone(phone);
  const draft = createStudioDraft(value, decodeLinesDraft, mode);
  gameView(draft).set(view);
  const openStage = vi.fn();
  render(
    <GameSummary
      draft={draft}
      stage={stage}
      available={["game", "targets", stage]}
      openStage={openStage}
    />,
  );
  const summary = within(screen.getByRole("region", { name: "Game summary" }));
  const facts = () =>
    summary
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
  return { draft, summary, facts, openStage };
}

it("lists the game's facts and next step on desktop, without the rail's targets", () => {
  const { summary, facts } = open();
  expect(summary.getByText("Nothing selected")).toBeVisible();
  expect(facts()).toEqual([
    ["Grid", "5×3 Lines"],
    ["Symbols", "6"],
    ["Reels", "5 × 10 stops"],
    ["Paylines", "5 enabled"],
    ["Features", "None"],
    ["Max win", "5000×"],
  ]);
  expect(summary.getByText("No paytable rows need attention")).toBeVisible();
  expect(summary.queryByRole("button", { name: "Open Paytable" })).toBeNull();
  expect(summary.getByText("Select a symbol to edit it here.")).toBeVisible();
  expect(summary.getByText("Next step: Continue to Targets.")).toBeVisible();
});

it("starts with unrounded targets on phones, which have no rail", () => {
  const { summary, facts } = open(orchardLines, { phone: true });
  expect(facts().slice(0, 2)).toEqual([
    ["Target RTP", "96%"],
    ["Hit rate", "35%"],
  ]);
  expect(summary.queryByText("Nothing selected")).toBeNull();
  expect(summary.queryByText(/Select a symbol/u)).toBeNull();
  expect(summary.getByText("Next step: Continue to Targets.")).toBeVisible();
});

it.each([
  ["game", "Reels"],
  ["generate", "Overview"],
] as const)("keeps the wider hint on %s %s", (stage, view) => {
  const { summary } = open(orchardLines, { stage, view });
  expect(
    summary.getByText("Select a symbol, reel or payout to edit it here."),
  ).toBeVisible();
  expect(Boolean(summary.queryByText(/Next step/u))).toBe(stage === "game");
});

it("names disabled symbols, uneven reels and independent cells", () => {
  const [first = [], ...others] = orchardLines.strips;
  const { draft, facts } = open({
    ...orchardLines,
    awards: orchardLines.awards.filter(({ symbolId }) => symbolId !== "seven"),
    symbols: orchardLines.symbols.map((symbol) =>
      symbol.id === "seven" ? { ...symbol, enabled: false } : symbol,
    ),
    strips: [[...first, "star", "star"], ...others].map((strip) =>
      strip.map((id) => (id === "seven" ? "cherry" : id)),
    ),
  });
  expect(facts()).toContainEqual(["Symbols", "5 of 6 on"]);
  expect(facts()).toContainEqual(["Reels", "5 · 12, 10, 10, 10, 10 stops"]);
  act(() =>
    draft.edit("Cells", (value) => ({ ...value, source: "independent" })),
  );
  expect(facts()).toContainEqual(["Reels", "Independent cells"]);
});

it("reads the active mode and drops paylines that no rule uses", () => {
  const override = orchardFreeSpins.modeOverrides!["free-spins"]!;
  const value: LinesDraft = {
    ...orchardFreeSpins,
    modeOverrides: {
      "free-spins": {
        ...override,
        winRules: {
          between: "sum",
          stack: "highest",
          wilds: [],
          multipliers: [],
          rules: [
            {
              id: "ways",
              kind: "ways",
              direction: "left-to-right",
              minimum: 3,
              within: "sum",
              exclusive: false,
              overlap: true,
              symbols: ["cherry"],
              awards: [{ count: 3, amount: "500000" }],
              priority: 0,
            },
          ],
        },
      },
    },
  };
  const { facts } = open(value, { mode: "free-spins" });
  expect(facts()).toContainEqual(["Grid", "5×3 Ways"]);
  expect(facts()).toContainEqual(["Features", "Free Spins"]);
  expect(facts().map(([label]) => label)).not.toContain("Paylines");
});

it.each([
  [1, "1 paytable row needs attention"],
  [2, "2 paytable rows need attention"],
])("counts %i issues and opens Paytable", async (count, text) => {
  const user = userEvent.setup();
  // A 3-match award locked above the 5-match one leaves no legal progression.
  const lock = (
    game: LinesDraft,
    symbolId: string,
    matches: number,
    amount: string,
  ) =>
    editPay(
      game,
      { symbolId, count: matches },
      {
        policy: "Locked",
        increment: "",
        amount,
        min: "",
        max: "",
        preference: "amount",
      },
    );
  // Locking Star breaks its own row. Locking Bell breaks Star's too.
  const symbolId = count === 1 ? "star" : "bell";
  const broken = lock(lock(orchardLines, symbolId, 5, "2"), symbolId, 3, "4");
  const { draft, summary, openStage } = open(broken);
  expect(summary.getByText(text)).toBeVisible();
  await user.click(summary.getByRole("button", { name: "Open Paytable" }));
  expect(gameView(draft).get()).toBe("Paytable");
  expect(openStage).toHaveBeenCalledWith("game");
});

it("turns a reel stop selection into its symbol when opening Paytable", async () => {
  const user = userEvent.setup();
  const lock = (game: LinesDraft, matches: number, amount: string) =>
    editPay(
      game,
      { symbolId: "star", count: matches },
      {
        policy: "Locked",
        increment: "",
        amount,
        min: "",
        max: "",
        preference: "amount",
      },
    );
  const { draft, summary } = open(lock(lock(orchardLines, 5, "2"), 3, "4"), {
    stage: "targets",
    view: "Reels",
  });
  act(() => draft.select({ kind: "reel-stop", id: "0:1" }));
  await user.click(summary.getByRole("button", { name: "Open Paytable" }));
  expect(draft.selection.get()).toEqual({
    kind: "symbol",
    id: orchardLines.strips[0]![1],
  });
});
