import { describe, expect, it } from "vitest";
import { orchardLines } from "../model/lines-starter";
import { pocketLines } from "../model/pocket-lines";
import type { LinesDraft } from "../model/lines-draft";
import {
  evaluateNaturalBaseLines,
  evaluateWinsBySymbol,
} from "./game-synthesizer";

const split = (draft: LinesDraft) =>
  new Map(
    evaluateWinsBySymbol(draft).symbols.map(({ symbolId, ...wins }) => [
      symbolId,
      wins,
    ]),
  );

describe("where wins come from", () => {
  // Pocket Lines: every reel is cherry, cherry, lemon, lemon, and the top and
  // middle rows pay 1, 2 and 3 for 3, 4 and 5 in a row. A reel's four stops show
  // each pair of symbols on those rows once, so the two lines are independent
  // and each cell is a cherry half the time.
  //
  // One line pays cherry with chance 1/8: 1× at 1/16, 2× at 1/32, 3× at 1/32.
  // In 1,024 spins:
  //   cherry on one line, nothing on the other  2 × 1/8 × 3/4 = 192
  //   cherry on both lines                      1/64          =  16
  //   cherry on one and lemon on the other      2 × 1/64      =  32
  // Those last 32 are 2 × (2 + 1 + 1) × (2 + 1 + 1), by how often each pays 1×,
  // 2× and 3×. They pay the same in 2 × (4 + 1 + 1) = 12, so each symbol pays more
  // in 10.
  it("counts a spin once, for the symbol that paid most", () => {
    const wins = split(pocketLines);
    // Cherry comes first in the game, so it takes the spins that tie.
    expect(wins.get("cherry")?.hitRate).toBe((192 + 16 + 10 + 12) / 1024);
    expect(wins.get("lemon")?.hitRate).toBe((192 + 16 + 10) / 1024);
    // Two lines, each paying 1/16 × 1 + 1/32 × 2 + 1/32 × 3 for each symbol.
    expect(wins.get("cherry")?.rtp).toBeCloseTo(7 / 16, 12);
    expect(wins.get("lemon")?.rtp).toBeCloseTo(7 / 16, 12);
  });

  it("gives ties to the symbol the game lists first", () => {
    const wins = split({
      ...pocketLines,
      symbols: [...pocketLines.symbols].reverse(),
    });
    expect(wins.get("lemon")?.hitRate).toBe(230 / 1024);
    expect(wins.get("cherry")?.hitRate).toBe(218 / 1024);
  });

  it("adds a symbol's lines before it compares", () => {
    // Two cherry lines of 1× beat one lemon line of 1.5×, which one would not.
    // Reels hold only these cells, so each game has one outcome.
    const line = (id: string, row: number) => ({
      ...pocketLines.lines[0]!,
      id,
      rows: [row, row, row, row, row],
    });
    const wins = split({
      ...pocketLines,
      strips: Array.from({ length: 5 }, () => ["cherry", "cherry", "lemon"]),
      lines: [line("a", 0), line("b", 1), line("c", 2)],
      awards: [
        { symbolId: "cherry", count: 5, multiplier: "1" },
        { symbolId: "lemon", count: 5, multiplier: "1.5" },
      ],
    });
    // All five reels must agree. Each of the three stops puts lemon on one row
    // and cherries on the other two, so 3 of 243 spins pay both.
    // A lone cherry row needs every reel to avoid lemon there: 2^5 of 243 for
    // each row, 3 × 32 rows in all, two of them in each of the 3 spins above.
    expect(wins.get("cherry")?.hitRate).toBe((3 * 32 - 3) / 243);
    expect(wins.get("lemon")?.hitRate).toBe(0);
  });

  it("adds up to the figures Studio shows", () => {
    for (const draft of [
      orchardLines,
      pocketLines,
      { ...orchardLines, source: "independent" as const },
    ]) {
      const shown = evaluateNaturalBaseLines(draft);
      const { symbols, ...figures } = evaluateWinsBySymbol(draft);
      const total = (part: "hitRate" | "rtp") =>
        symbols.reduce((sum, wins) => sum + wins[part], 0);
      expect(figures).toEqual(shown);
      expect(shown.hitRate).toBeGreaterThan(0);
      expect(total("hitRate")).toBeCloseTo(shown.hitRate, 12);
      expect(total("rtp")).toBeCloseTo(shown.rtp, 12);
    }
  });

  it("gives nothing for a game with no lines", () => {
    const { symbols, hitRate } = evaluateWinsBySymbol({
      ...pocketLines,
      lines: [],
    });
    expect(hitRate).toBe(0);
    expect(symbols.every((wins) => wins.hitRate === 0 && wins.rtp === 0)).toBe(
      true,
    );
  });
});
