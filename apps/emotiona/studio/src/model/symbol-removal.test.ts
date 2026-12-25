import { describe, expect, it } from "vitest";
import { classicWinRules } from "../round-contract/win-rules";
import { changeSymbolParticipation, symbolRemovalBlocker } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import type { ModeOverride } from "./mode-overrides";

/** Star sits on every reel of the starter and has awards. */
const base: LinesDraft = orchardLines;
const strips = base.strips.map((strip) => [...strip]);
const starStop = strips[0]!.indexOf("star");

const winRules = {
  ...classicWinRules,
  rules: classicWinRules.rules.map((rule) => ({
    ...rule,
    symbols: ["star"],
  })),
};
const gridEffects = {
  refill: [["star", 1]],
  actions: [],
} as unknown as NonNullable<LinesDraft["gridEffects"]>;
const lockedStops = [{ reel: 0, stop: starStop }];
const reelConstraints = [{ reel: 0, counts: [{ symbolId: "star", count: 1 }] }];

const reels = (
  extra: Partial<NonNullable<ModeOverride["reels"]>>,
): NonNullable<ModeOverride["reels"]> => ({
  source: "cyclic",
  strips,
  ...extra,
});

const inFreeSpins = (override: ModeOverride): LinesDraft => ({
  ...base,
  modeOverrides: { "free-spins": override },
});

const rest = "Remove it there before you disable or delete it.";

const cases: readonly [
  name: string,
  draft: LinesDraft,
  expected: {
    readonly cause: string;
    readonly modeId: string;
    readonly section: string | undefined;
    readonly message: string;
  },
][] = [
  [
    "Free Spins trigger",
    { ...base, freeSpins: { symbolId: "star" } as never },
    {
      cause: "free-spins-trigger",
      modeId: "base",
      section: "Features",
      message:
        "Star starts Free Spins. Choose another trigger symbol before you disable or delete it.",
    },
  ],
  [
    "Hold & Spin trigger",
    { ...base, holdSpin: { symbolId: "star" } as never },
    {
      cause: "hold-spin-trigger",
      modeId: "base",
      section: "Features",
      message:
        "Star starts Hold & Spin. Choose another trigger symbol before you disable or delete it.",
    },
  ],
  [
    "Grid effects",
    { ...base, gridEffects },
    {
      cause: "grid-effects",
      modeId: "base",
      section: "Features",
      message: `Grid effects uses Star. ${rest}`,
    },
  ],
  [
    "Grid effects in a mode",
    inFreeSpins({ gridEffects }),
    {
      cause: "grid-effects",
      modeId: "free-spins",
      section: "Features",
      message: `In Free Spins, Grid effects uses Star. ${rest}`,
    },
  ],
  [
    "Win rules",
    { ...base, winRules },
    {
      cause: "win-rules",
      modeId: "base",
      section: "Win Rules",
      message: `A win rule uses Star. ${rest}`,
    },
  ],
  [
    "Win rules in a mode",
    inFreeSpins({ winRules }),
    {
      cause: "win-rules",
      modeId: "free-spins",
      section: "Win Rules",
      message: `In Free Spins, a win rule uses Star. ${rest}`,
    },
  ],
  [
    "Locked stops",
    { ...base, lockedStops },
    {
      cause: "locked-stops",
      modeId: "base",
      section: "Reels",
      message:
        "Star is on locked reel stops. Unlock them before you disable or delete it.",
    },
  ],
  [
    "Locked stops in a mode",
    inFreeSpins({ reels: reels({ lockedStops }) }),
    {
      cause: "locked-stops",
      modeId: "free-spins",
      section: "Reels",
      message:
        "In Free Spins, Star is on locked reel stops. Unlock them before you disable or delete it.",
    },
  ],
  [
    "Locked count",
    { ...base, reelConstraints },
    {
      cause: "locked-count",
      modeId: "base",
      section: "Reels",
      message:
        "Star has a locked count on a reel. Unlock it before you disable or delete it.",
    },
  ],
  [
    "Locked count in a mode",
    inFreeSpins({ reels: reels({ reelConstraints }) }),
    {
      cause: "locked-count",
      modeId: "free-spins",
      section: "Reels",
      message:
        "In Free Spins, Star has a locked count on a reel. Unlock it before you disable or delete it.",
    },
  ],
  [
    "Last enabled symbol",
    {
      ...base,
      symbols: base.symbols.map((symbol) => ({
        ...symbol,
        enabled: symbol.id === "star",
      })),
    },
    {
      cause: "last-enabled",
      modeId: "base",
      section: undefined,
      message:
        "Star is the only enabled symbol. Enable another symbol before you disable or delete it.",
    },
  ],
  [
    "Only positive cell weight",
    {
      ...base,
      source: "independent",
      cellWeights: base.symbols.map(({ id }) => [id, id === "star" ? 5 : 0]),
    },
    {
      cause: "only-cell-weight",
      modeId: "base",
      section: "Reels",
      message:
        "Star is the only symbol with a cell weight above 0. Give another symbol a weight before you disable or delete it.",
    },
  ],
  [
    "Only positive cell weight in a mode",
    inFreeSpins({
      reels: reels({
        source: "independent",
        cellWeights: base.symbols.map(({ id }) => [id, id === "star" ? 5 : 0]),
      }),
    }),
    {
      cause: "only-cell-weight",
      modeId: "free-spins",
      section: "Reels",
      message:
        "In Free Spins, Star is the only symbol with a cell weight above 0. Give another symbol a weight before you disable or delete it.",
    },
  ],
];

describe("symbolRemovalBlocker", () => {
  it.each(cases)("reports %s", (_name, draft, expected) => {
    expect(symbolRemovalBlocker(draft, "star")).toEqual(expected);
    for (const action of ["disable", "delete"] as const)
      expect(() =>
        changeSymbolParticipation(draft, "star", action, "cherry"),
      ).toThrow(expected.message);
  });

  it("is clear when only the replacement is missing", () => {
    expect(symbolRemovalBlocker(base, "star")).toBeUndefined();
    expect(() => changeSymbolParticipation(base, "star", "delete", "")).toThrow(
      "Choose an enabled replacement",
    );
  });

  it("does not count cell weights while the reels are cyclic", () => {
    const draft: LinesDraft = {
      ...base,
      cellWeights: base.symbols.map(({ id }) => [id, id === "star" ? 5 : 0]),
    };
    expect(symbolRemovalBlocker(draft, "star")).toBeUndefined();
  });

  it("skips the last two causes for a disabled symbol", () => {
    const draft: LinesDraft = {
      ...base,
      symbols: base.symbols.map((symbol) => ({ ...symbol, enabled: false })),
    };
    expect(symbolRemovalBlocker(draft, "star")).toBeUndefined();
  });

  it("keeps the order of causes", () => {
    expect(
      symbolRemovalBlocker(
        {
          ...base,
          holdSpin: { symbolId: "star" } as never,
          winRules,
          lockedStops,
        },
        "star",
      )?.cause,
    ).toBe("hold-spin-trigger");
    expect(
      symbolRemovalBlocker(
        { ...inFreeSpins({ winRules }), lockedStops },
        "star",
      )?.cause,
    ).toBe("win-rules");
  });

  it("still rejects a count lock on the replacement", () => {
    const draft: LinesDraft = {
      ...base,
      reelConstraints: [
        { reel: 0, counts: [{ symbolId: "cherry", count: 4 }] },
      ],
    };
    expect(symbolRemovalBlocker(draft, "star")).toBeUndefined();
    expect(() =>
      changeSymbolParticipation(draft, "star", "delete", "cherry"),
    ).toThrow("Unlock the Cherry count");
    expect(() =>
      changeSymbolParticipation(
        inFreeSpins({
          reels: reels({ reelConstraints: draft.reelConstraints! }),
        }),
        "star",
        "delete",
        "cherry",
      ),
    ).toThrow(/\[free-spins · reels\] Unlock the Cherry count/u);
  });
});
