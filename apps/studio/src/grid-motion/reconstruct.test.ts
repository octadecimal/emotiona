import { describe, expect, it } from "vitest";
import {
  cellMotionClasses,
  cellStyleVars,
  reconstructCascadeMotion,
  reconstructGridEffectMotion,
  reconstructInitialDropMotion,
  type CellMotion,
  type GridMotionPlan,
  type MotionGrid,
} from "./index";

/** Columns written top-to-bottom; `.` is an empty (null) cell. */
function grid(...columns: string[]): MotionGrid {
  return columns.map((column) =>
    [...column].map((symbol) => (symbol === "." ? null : symbol)),
  );
}

function keys(...list: string[]): ReadonlySet<string> {
  return new Set(list);
}

function motion(plan: GridMotionPlan, key: string): CellMotion {
  const found = plan.cells.get(key);
  if (found === undefined) {
    throw new Error(`no motion for ${key}`);
  }
  return found;
}

/** kind:dropRows[:opacity] for each row of a column, top to bottom. */
function column(plan: GridMotionPlan, col: number, rows: number): string[] {
  return Array.from({ length: rows }, (_, row) => {
    const cell = motion(plan, `${col},${row}`);
    const opacity = cell.startOpacity === 1 ? "" : `:${cell.startOpacity}`;
    return `${cell.kind}:${cell.dropRows}${opacity}`;
  });
}

describe("reconstructCascadeMotion — hand-derived drop_symbols outcomes", () => {
  it("drops survivors and refills a standard 5x3 grid", () => {
    // col0 clears C (bottom): A,B fall one row, one refill on top.
    // col1 clears E (middle): D falls one row, F stays.
    // col2 clears nothing. col3 clears everything. col4 clears the top.
    const plan = reconstructCascadeMotion({
      before: grid("ABC", "DEF", "GHI", "JKL", "MNO"),
      after: grid("XAB", "YDF", "GHI", "PQR", "SNO"),
      clearedKeys: keys("0,2", "1,1", "3,0", "3,1", "3,2", "4,0"),
      speed: 1,
    });

    expect(plan.operation).toBe("cascade");
    expect(plan.exactMatch).toBe(true);
    expect(plan.fellColumnCount).toBe(4);
    expect([...plan.clearedKeys].sort()).toEqual(
      ["0,2", "1,1", "3,0", "3,1", "3,2", "4,0"].sort(),
    );
    expect(column(plan, 0, 3)).toEqual(["refill:1", "fall:1", "fall:1"]);
    expect(column(plan, 1, 3)).toEqual(["refill:1", "fall:1", "stay:0"]);
    expect(column(plan, 2, 3)).toEqual(["stay:0", "stay:0", "stay:0"]);
    expect(column(plan, 3, 3)).toEqual(["refill:3", "refill:3", "refill:3"]);
    expect(column(plan, 4, 3)).toEqual(["refill:1", "stay:0", "stay:0"]);

    // 1x, chain 1, standard stagger 32ms per column.
    expect(motion(plan, "0,0")).toEqual({
      kind: "refill",
      dropRows: 1,
      startOpacity: 1,
      durationMs: 254,
      delayMs: 0,
      glint: true,
    });
    expect(motion(plan, "1,1")).toEqual({
      kind: "fall",
      dropRows: 1,
      startOpacity: 1,
      durationMs: 254,
      delayMs: 32,
    });
    expect(motion(plan, "3,2").durationMs).toBe(302);
    expect(motion(plan, "3,2").delayMs).toBe(96);
    expect(motion(plan, "2,0")).toEqual({
      kind: "stay",
      dropRows: 0,
      startOpacity: 1,
      durationMs: 0,
      delayMs: 0,
    });
  });

  it("drops a top segment as one coherent stack of emptyCount rows", () => {
    // [A,B,C,D] clearing B and D → [_,_,A,C].
    const plan = reconstructCascadeMotion({
      before: grid("ABCD"),
      after: grid("XYAC"),
      clearedKeys: keys("0,1", "0,3"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect(column(plan, 0, 4)).toEqual([
      "refill:2",
      "refill:2",
      "fall:2",
      "fall:1",
    ]);
  });

  it("splits a column at a middle sticky barrier", () => {
    // [A,B,S,C,D] with S held; clearing B and D.
    // Rust: D slot empties, C → row 4; barrier resets bottom to 2; A → row 1.
    const plan = reconstructCascadeMotion({
      before: grid("ABSCD"),
      after: grid("PASQC"),
      clearedKeys: keys("0,1", "0,4"),
      barrierKeys: keys("0,2"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect(column(plan, 0, 5)).toEqual([
      "refill:1",
      "fall:1",
      "barrier:0",
      "refill:1:0.25",
      "fall:1",
    ]);
  });

  it("measures sub-barrier refills from the barrier above", () => {
    // [S,A,B,C] with a top barrier; clearing A and B → [S,_,_,C].
    const plan = reconstructCascadeMotion({
      before: grid("SABC"),
      after: grid("SPQC"),
      clearedKeys: keys("0,1", "0,2"),
      barrierKeys: keys("0,0"),
      speed: 1,
    });
    expect(column(plan, 0, 4)).toEqual([
      "barrier:0",
      "refill:1:0.25",
      "refill:2:0.25",
      "stay:0",
    ]);
  });

  it("handles top and consecutive barriers in one column", () => {
    // [S,A,B,T,U,C] with S,T,U held; clearing A and C. A held cell that wins
    // is never cleared, so clearing T is ignored.
    const plan = reconstructCascadeMotion({
      before: grid("SABTUC"),
      after: grid("SPBTUQ"),
      clearedKeys: keys("0,1", "0,3", "0,5"),
      barrierKeys: keys("0,0", "0,3", "0,4"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect([...plan.clearedKeys].sort()).toEqual(["0,1", "0,5"]);
    expect(column(plan, 0, 6)).toEqual([
      "barrier:0",
      "refill:1:0.25",
      "stay:0",
      "barrier:0",
      "barrier:0",
      "refill:1:0.25",
    ]);
    expect(motion(plan, "0,0").durationMs).toBe(0);
  });

  it("keeps a bottom barrier in place while the segment above compacts", () => {
    // [A,B,C,S] with S held at the bottom; clearing C → [_,A,B,S].
    const plan = reconstructCascadeMotion({
      before: grid("ABCS"),
      after: grid("XABS"),
      clearedKeys: keys("0,2"),
      barrierKeys: keys("0,3"),
      speed: 1,
    });
    expect(column(plan, 0, 4)).toEqual([
      "refill:1",
      "fall:1",
      "fall:1",
      "barrier:0",
    ]);
  });

  it("treats inactive staggered-layout cells as barriers", () => {
    // Diamond column: rows 0 and 4 inactive. Clearing C (row 3).
    const plan = reconstructCascadeMotion({
      before: grid(".ABC.", "ABCDE"),
      after: grid(".RAB.", "ABCDE"),
      clearedKeys: keys("0,3"),
      inactiveKeys: keys("0,0", "0,4"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect(plan.fellColumnCount).toBe(1);
    expect(column(plan, 0, 5)).toEqual([
      "barrier:0",
      "refill:1:0.25",
      "fall:1",
      "fall:1",
      "barrier:0",
    ]);
  });

  it("keeps pre-existing nulls from earlier remove or collect steps empty", () => {
    // [A,_,B,C] (row 1 removed earlier); clearing C → [_,_,A,B].
    const plan = reconstructCascadeMotion({
      before: grid("A.BC"),
      after: grid("PQAB"),
      clearedKeys: keys("0,3"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect([...plan.clearedKeys]).toEqual(["0,3"]);
    expect(column(plan, 0, 4)).toEqual([
      "refill:2",
      "refill:2",
      "fall:2",
      "fall:1",
    ]);
  });

  it("uses the dense stagger and chain acceleration", () => {
    // 6x5 dense, chain 3 at 1x: stagger round(22 * 0.84) = 18,
    // one-row drop round(254 * 0.84) = 213.
    const before = grid("ABCDE", "ABCDE", "ABCDE", "ABCDE", "ABCDE", "ABCDE");
    const after = grid("ABCDE", "ABCDE", "ABCDE", "ABCDE", "ABCDE", "XABCD");
    const plan = reconstructCascadeMotion({
      before,
      after,
      clearedKeys: keys("5,4"),
      dense: true,
      speed: 1,
      chainIndex: 3,
    });
    expect(motion(plan, "5,4")).toMatchObject({
      kind: "fall",
      dropRows: 1,
      durationMs: 213,
      delayMs: 90,
    });
  });

  it("plans instant playback with zero durations and no animation classes", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ABC"),
      after: grid("XAB"),
      clearedKeys: keys("0,2"),
      speed: 0,
    });
    expect(column(plan, 0, 3)).toEqual(["refill:1", "fall:1", "fall:1"]);
    for (const cell of plan.cells.values()) {
      expect(cell.durationMs).toBe(0);
      expect(cell.delayMs).toBe(0);
      expect(cellMotionClasses(cell)).toEqual([]);
    }
  });

  it("clamps every cell to maxDurationMs, scaling delay and duration together", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ABC", "DEF", "GHI", "JKL", "MNO"),
      after: grid("XAB", "YDF", "GHI", "PQR", "SNO"),
      clearedKeys: keys("0,2", "1,1", "3,0", "3,1", "3,2", "4,0"),
      speed: 1,
      maxDurationMs: 100,
    });
    for (const cell of plan.cells.values()) {
      expect(cell.delayMs + cell.durationMs).toBeLessThanOrEqual(100);
    }
    // col4 unclamped: delay 128 + duration 254 = 382 → scaled by 100/382.
    const last = motion(plan, "4,0");
    expect(last.durationMs).toBeGreaterThan(60);
    expect(last.delayMs).toBeGreaterThan(30);
    expect(last.delayMs).toBeLessThan(last.durationMs);
  });
});

describe("reconstructCascadeMotion — recovery and safe fallback", () => {
  it("recovers survivor shifts by subsequence when clearedKeys is empty", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ABC", "DEF"),
      after: grid("XAB", "DEF"),
      clearedKeys: keys(),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect([...plan.clearedKeys]).toEqual(["0,2"]);
    expect(column(plan, 0, 3)).toEqual(["refill:1", "fall:1", "fall:1"]);
    expect(column(plan, 1, 3)).toEqual(["stay:0", "stay:0", "stay:0"]);
  });

  it("recovers when clearedKeys names the wrong cells", () => {
    // Trace really cleared B (row 1); caller claims A (row 0).
    const plan = reconstructCascadeMotion({
      before: grid("ABCD"),
      after: grid("XACD"),
      clearedKeys: keys("0,0"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect([...plan.clearedKeys]).toEqual(["0,1"]);
    expect(column(plan, 0, 4)).toEqual([
      "refill:1",
      "fall:1",
      "stay:0",
      "stay:0",
    ]);
  });

  it("recovers across barriers", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ABSCD"),
      after: grid("PASQC"),
      clearedKeys: keys(),
      barrierKeys: keys("0,2"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(true);
    expect(column(plan, 0, 5)).toEqual([
      "refill:1",
      "fall:1",
      "barrier:0",
      "refill:1:0.25",
      "fall:1",
    ]);
  });

  it("falls back to changed-cell refills when a barrier changes", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ASB", "CDE"),
      after: grid("ATB", "CDE"),
      clearedKeys: keys("0,1"),
      barrierKeys: keys("0,1", "1,0"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(false);
    expect(column(plan, 0, 3)).toEqual(["stay:0", "refill:1", "stay:0"]);
    expect(column(plan, 1, 3)).toEqual(["barrier:0", "stay:0", "stay:0"]);
    expect(motion(plan, "0,1").glint).toBe(true);
  });

  it("falls back when the after grid leaves a gap under a symbol", () => {
    const plan = reconstructCascadeMotion({
      before: grid("ABC"),
      after: grid("AB."),
      clearedKeys: keys("0,2"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(false);
    expect(column(plan, 0, 3)).toEqual(["stay:0", "stay:0", "refill:1"]);
  });

  it("never throws on mismatched grid shapes", () => {
    const plan = reconstructCascadeMotion({
      before: grid("AB", "CD"),
      after: grid("ABC"),
      clearedKeys: keys("0,0", "9,9"),
      speed: 1,
    });
    expect(plan.exactMatch).toBe(false);
    expect(column(plan, 0, 3)).toEqual(["stay:0", "stay:0", "refill:1"]);
  });
});

/**
 * Independent oracle: per segment between barriers, survivors keep their
 * top-to-bottom order and stack against the segment floor; empties go on top.
 * (The production code mirrors Rust's swap loop instead.)
 */
function oracleColumn(
  before: readonly (string | null)[],
  cleared: ReadonlySet<number>,
  barriers: ReadonlySet<number>,
): { after: (string | null)[]; motions: string[] } {
  const rows = before.length;
  const after: (string | null)[] = [];
  const motions: string[] = [];
  let start = 0;
  while (start < rows) {
    if (barriers.has(start)) {
      after[start] = before[start] ?? null;
      motions[start] = "barrier:0";
      start += 1;
      continue;
    }
    let end = start;
    while (end < rows && !barriers.has(end)) end += 1;
    const survivors: { symbol: string; row: number }[] = [];
    for (let row = start; row < end; row += 1) {
      const symbol = before[row] ?? null;
      if (symbol !== null && !cleared.has(row)) survivors.push({ symbol, row });
    }
    const empty = end - start - survivors.length;
    for (let i = 0; i < empty; i += 1) {
      const row = start + i;
      after[row] = `refill-${row}`;
      motions[row] =
        start === 0 ? `refill:${empty}` : `refill:${row - (start - 1)}:0.25`;
    }
    survivors.forEach((survivor, i) => {
      const row = start + empty + i;
      after[row] = survivor.symbol;
      const drop = row - survivor.row;
      motions[row] = `${drop > 0 ? "fall" : "stay"}:${drop}`;
    });
    start = end;
  }
  return { after, motions };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("reconstructCascadeMotion — Rust parity across 1..8 x 1..8 grids", () => {
  it("matches the segment-stacking oracle with and without clearedKeys", () => {
    const random = mulberry32(0x5eed);
    let cases = 0;
    for (let reels = 1; reels <= 8; reels += 1) {
      for (let rows = 1; rows <= 8; rows += 1) {
        for (let trial = 0; trial < 6; trial += 1) {
          const before: (string | null)[][] = [];
          const after: (string | null)[][] = [];
          const expected: string[][] = [];
          const clearedKeys = new Set<string>();
          const barrierKeys = new Set<string>();
          const inactiveKeys = new Set<string>();
          for (let col = 0; col < reels; col += 1) {
            const cleared = new Set<number>();
            const barriers = new Set<number>();
            const columnBefore: (string | null)[] = [];
            for (let row = 0; row < rows; row += 1) {
              const roll = random();
              const key = `${col},${row}`;
              if (roll < 0.12) {
                barriers.add(row);
                barrierKeys.add(key);
              } else if (roll < 0.18) {
                barriers.add(row);
                inactiveKeys.add(key);
              }
              // Unique symbols so subsequence recovery is unambiguous;
              // 10% of cells start empty (earlier remove/collect).
              columnBefore.push(random() < 0.1 ? null : `s${col}-${row}`);
              if (random() < 0.35) {
                cleared.add(row);
                clearedKeys.add(key);
              }
            }
            const oracle = oracleColumn(columnBefore, cleared, barriers);
            before.push(columnBefore);
            after.push(oracle.after);
            expected.push(oracle.motions);
          }

          for (const given of [clearedKeys, new Set<string>()]) {
            const plan = reconstructCascadeMotion({
              before,
              after,
              clearedKeys: given,
              barrierKeys,
              inactiveKeys,
              dense: reels > 5,
              speed: 1,
            });
            expect(plan.exactMatch).toBe(true);
            for (let col = 0; col < reels; col += 1) {
              expect(
                column(plan, col, rows),
                `${reels}x${rows} col ${col}`,
              ).toEqual(expected[col]);
            }
            cases += 1;
          }
        }
      }
    }
    expect(cases).toBe(8 * 8 * 6 * 2);
  });
});

describe("reconstructInitialDropMotion", () => {
  it("drops unblocked cells a full column and pins carried barriers", () => {
    const plan = reconstructInitialDropMotion({
      reels: 3,
      rows: 3,
      barrierKeys: keys("1,1"),
      inactiveKeys: keys("2,0"),
      speed: 1,
    });
    expect(plan.operation).toBe("initial");
    expect(plan.fellColumnCount).toBe(3);
    expect(column(plan, 0, 3)).toEqual(["fall:3", "fall:3", "fall:3"]);
    expect(column(plan, 1, 3)).toEqual(["fall:3", "barrier:0", "fall:3"]);
    expect(column(plan, 2, 3)).toEqual(["barrier:0", "fall:3", "fall:3"]);
    // 240 + 3 * 18 = 294ms, 32ms column stagger at 1x.
    expect(motion(plan, "2,2")).toEqual({
      kind: "fall",
      dropRows: 3,
      startOpacity: 1,
      durationMs: 294,
      delayMs: 64,
    });
    expect(cellMotionClasses(motion(plan, "1,1"))).toEqual([
      "gm-layer-barrier",
    ]);
  });

  it("uses the dense stagger, speed, and maxDurationMs", () => {
    const plan = reconstructInitialDropMotion({
      reels: 8,
      rows: 8,
      dense: true,
      speed: 2,
      maxDurationMs: 200,
    });
    for (const cell of plan.cells.values()) {
      expect(cell.delayMs + cell.durationMs).toBeLessThanOrEqual(200);
    }
    // 2x: duration round(384 / 2) = 192, stagger 11 → col 0 fits unclamped.
    expect(motion(plan, "0,0").durationMs).toBe(192);
    expect(motion(plan, "0,0").delayMs).toBe(0);
  });
});

describe("reconstructGridEffectMotion", () => {
  it("flips mystery cells with a 45ms column stagger", () => {
    const plan = reconstructGridEffectMotion({
      operation: "mystery",
      before: grid("AMC", "MBC"),
      after: grid("AWC", "WBC"),
      changedKeys: keys("0,1", "1,0"),
      speed: 1,
    });
    expect(plan.operation).toBe("mystery");
    expect(motion(plan, "0,1")).toEqual({
      kind: "mystery",
      dropRows: 0,
      startOpacity: 1,
      durationMs: 320,
      delayMs: 0,
    });
    expect(motion(plan, "1,0").delayMs).toBe(45);
    expect(motion(plan, "0,0").kind).toBe("stay");
    expect(cellMotionClasses(motion(plan, "0,1"))).toEqual(["gm-anim-mystery"]);
  });

  it("derives changed cells from the grids when none are given", () => {
    const plan = reconstructGridEffectMotion({
      operation: "mystery",
      before: grid("AMC"),
      after: grid("AWC"),
      speed: 1,
    });
    expect(column(plan, 0, 3)).toEqual(["stay:0", "mystery:0", "stay:0"]);
  });

  it("sweeps expanded cells row by row", () => {
    const plan = reconstructGridEffectMotion({
      operation: "expand",
      before: grid("AWB", "CDE"),
      after: grid("WWW", "CDE"),
      changedKeys: keys("0,0", "0,2"),
      speed: 2,
    });
    expect(motion(plan, "0,0")).toMatchObject({ kind: "expand", delayMs: 0 });
    // 280 / 2 = 140ms; row 2 delay 2 * 55 / 2 = 55ms.
    expect(motion(plan, "0,2")).toMatchObject({
      kind: "expand",
      durationMs: 140,
      delayMs: 55,
    });
    expect(motion(plan, "0,1").kind).toBe("stay");
  });

  it("pulses collected cells that clear to empty", () => {
    const plan = reconstructGridEffectMotion({
      operation: "collect",
      before: grid("$A$", "B$C"),
      after: grid(".A.", "B$C"),
      changedKeys: keys("0,0", "0,2", "1,1"),
      speed: 1,
    });
    expect([...plan.clearedKeys].sort()).toEqual(["0,0", "0,2"]);
    expect(motion(plan, "0,0")).toMatchObject({
      kind: "collect",
      durationMs: 300,
    });
    expect(motion(plan, "0,2").kind).toBe("collect");
    expect(motion(plan, "1,1").kind).toBe("stay");
  });

  it("pulses changed cells when a collect keeps every symbol", () => {
    const plan = reconstructGridEffectMotion({
      operation: "collect",
      before: grid("$A"),
      after: grid("$A"),
      changedKeys: keys("0,0"),
      speed: 1,
    });
    expect(motion(plan, "0,0").kind).toBe("collect");
  });

  it.each(["lock", "carry-lock", "hold"])(
    "snaps %s cells into place from lockedDiffKeys",
    (operation) => {
      const plan = reconstructGridEffectMotion({
        operation,
        before: grid("ABC", "DEF"),
        after: grid("ABC", "DEF"),
        changedKeys: keys(),
        barrierKeys: keys("0,0", "1,2"),
        lockedDiffKeys: keys("1,2"),
        speed: 1,
      });
      expect(motion(plan, "1,2")).toEqual({
        kind: "lock",
        dropRows: 0,
        startOpacity: 1,
        durationMs: 240,
        delayMs: 45,
      });
      expect(motion(plan, "0,0").kind).toBe("barrier");
      expect(motion(plan, "0,1").kind).toBe("stay");
      expect(cellMotionClasses(motion(plan, "1,2"))).toEqual(["gm-anim-lock"]);
    },
  );

  it("locks changed cells when lockedDiffKeys is absent", () => {
    const plan = reconstructGridEffectMotion({
      operation: "lock",
      before: grid("ABC"),
      after: grid("ABC"),
      changedKeys: keys("0,1"),
      speed: 1,
    });
    expect(motion(plan, "0,1").kind).toBe("lock");
  });

  it("bursts removed cells", () => {
    const plan = reconstructGridEffectMotion({
      operation: "remove",
      before: grid("ABC"),
      after: grid("A.C"),
      changedKeys: keys("0,1"),
      speed: 1,
    });
    expect([...plan.clearedKeys]).toEqual(["0,1"]);
    expect(motion(plan, "0,1")).toMatchObject({
      kind: "clear",
      durationMs: 180,
    });
    expect(cellMotionClasses(motion(plan, "0,1"))).toEqual(["gm-anim-clear"]);
  });

  it("refills empty cells from the top edge or the barrier above", () => {
    // col0: rows 0 and 2 empty, no barriers → drop row + 1.
    // col1: barrier at row 1, row 2 empty → drop 2 - 1 = 1, faded in.
    const plan = reconstructGridEffectMotion({
      operation: "refill",
      before: grid(".A.B", "CS.D"),
      after: grid("XAYB", "CSZD"),
      changedKeys: keys("0,0", "0,2", "1,2"),
      barrierKeys: keys("1,1"),
      speed: 1,
    });
    expect(plan.fellColumnCount).toBe(2);
    expect(column(plan, 0, 4)).toEqual([
      "refill:1",
      "stay:0",
      "refill:3",
      "stay:0",
    ]);
    expect(column(plan, 1, 4)).toEqual([
      "stay:0",
      "barrier:0",
      "refill:1:0.25",
      "stay:0",
    ]);
    expect(motion(plan, "0,2")).toMatchObject({
      glint: true,
      durationMs: 302,
      delayMs: 0,
    });
    expect(motion(plan, "1,2").delayMs).toBe(32);
  });

  it("drops every unblocked respin cell under the held barriers", () => {
    const plan = reconstructGridEffectMotion({
      operation: "respin",
      before: grid("ABC", "DEF"),
      after: grid("XBY", "DEZ"),
      changedKeys: keys("0,0", "0,2", "1,2"),
      barrierKeys: keys("0,1"),
      inactiveKeys: keys("1,0"),
      speed: 1,
    });
    expect(column(plan, 0, 3)).toEqual([
      "refill:1",
      "barrier:0",
      "refill:1:0.25",
    ]);
    expect(column(plan, 1, 3)).toEqual([
      "barrier:0",
      "refill:1:0.25",
      "refill:2:0.25",
    ]);
    expect(motion(plan, "0,0").glint).toBe(false);
    expect(cellMotionClasses(motion(plan, "0,0"))).toEqual(["gm-anim-drop"]);
  });

  it.each(["forced-grid", "something-new"])(
    "uses a subtle one-row refill for %s",
    (operation) => {
      const plan = reconstructGridEffectMotion({
        operation,
        before: grid("ABC"),
        after: grid("AXC"),
        changedKeys: keys("0,1"),
        speed: 1,
      });
      expect(plan.exactMatch).toBe(true);
      expect(column(plan, 0, 3)).toEqual(["stay:0", "refill:1", "stay:0"]);
      expect(motion(plan, "0,1").glint).toBe(false);
    },
  );

  it("clamps effects to maxDurationMs", () => {
    const plan = reconstructGridEffectMotion({
      operation: "expand",
      before: grid("AAAAAAAA"),
      after: grid("WWWWWWWW"),
      speed: 1,
      maxDurationMs: 150,
    });
    for (const cell of plan.cells.values()) {
      expect(cell.kind).toBe("expand");
      expect(cell.delayMs + cell.durationMs).toBeLessThanOrEqual(150);
    }
  });
});

describe("cell helpers", () => {
  it("maps motions to CSS custom properties", () => {
    expect(
      cellStyleVars({
        kind: "refill",
        dropRows: 2,
        startOpacity: 0.25,
        durationMs: 278,
        delayMs: 64,
        glint: true,
      }),
    ).toEqual({
      "--gm-drop-rows": "2",
      "--gm-drop-start-opacity": "0.25",
      "--gm-anim-dur": "278ms",
      "--gm-anim-delay": "64ms",
    });
  });

  it("maps motions to cell container classes", () => {
    const base = { dropRows: 1, startOpacity: 1, durationMs: 200, delayMs: 0 };
    expect(cellMotionClasses({ ...base, kind: "fall" })).toEqual([
      "gm-anim-drop",
    ]);
    expect(cellMotionClasses({ ...base, kind: "refill", glint: true })).toEqual(
      ["gm-anim-drop", "gm-anim-refill-glint"],
    );
    expect(cellMotionClasses({ ...base, kind: "stay", dropRows: 0 })).toEqual(
      [],
    );
    expect(cellMotionClasses({ ...base, kind: "collect" })).toEqual([
      "gm-anim-collect",
    ]);
    expect(cellMotionClasses({ ...base, kind: "expand" })).toEqual([
      "gm-anim-expand",
    ]);
  });
});
