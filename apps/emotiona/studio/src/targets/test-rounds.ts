/** The parts of a five-reel game that decide what its lines pay. */
interface LineGame {
  readonly strips: readonly (readonly string[])[];
  /** The lines that are on. */
  readonly lines: readonly { readonly rows: readonly number[] }[];
  readonly awards: readonly {
    readonly symbolId: string;
    readonly count: number;
    readonly multiplier: string;
  }[];
  /** The maximum win, in millionths of the wager. */
  readonly cap: number;
}

const millionths = (amount: string) => Math.round(Number(amount) * 1e6);

/** Plays one round at a time, sharing none of the synthesizer's counting. */
function table(game: LineGame) {
  const symbols = [...new Set(game.strips.flat())];
  const strips = game.strips.map((strip) =>
    strip.map((id) => symbols.indexOf(id)),
  );
  const lines = game.lines.map(({ rows }) => rows);
  // What a run of each length pays: the largest award that it reaches.
  const pays = symbols.map((id) =>
    [0, 1, 2, 3, 4, 5].map((run) =>
      Math.max(
        0,
        ...game.awards
          .filter(({ symbolId, count }) => symbolId === id && count <= run)
          .map(({ multiplier }) => millionths(multiplier)),
      ),
    ),
  );
  const stops = strips.map(() => 0);
  const seen = (reel: number, row: number) => {
    const strip = strips[reel] ?? [];
    return strip[((stops[reel] ?? 0) + row) % strip.length] ?? -1;
  };
  /** What the round at these stops pays before the maximum win. */
  const play = () => {
    let total = 0;
    for (const rows of lines) {
      const first = seen(0, rows[0] ?? 0);
      let run = 1;
      while (run < strips.length && seen(run, rows[run] ?? 0) === first) run++;
      total += pays[first]?.[run] ?? 0;
    }
    return total;
  };
  return { symbols, strips, lines, stops, play };
}

/**
 * Plays every stop combination of a five-reel game's lines. Tests use it to
 * check the synthesizer.
 */
export function countRounds(game: LineGame) {
  const { strips, stops, play } = table(game);
  const totals = new Map<number, number>();
  let rounds = 0;
  let hits = 0;
  let paid = 0;
  const count = () => {
    const total = play();
    rounds++;
    paid += total;
    if (total > 0) hits++;
    const payout = Math.min(total, game.cap);
    totals.set(payout, (totals.get(payout) ?? 0) + 1);
  };
  const turn = (reel: number) => {
    const strip = strips[reel];
    if (!strip) {
      count();
      return;
    }
    for (let stop = 0; stop < strip.length; stop++) {
      stops[reel] = stop;
      turn(reel + 1);
    }
  };
  turn(0);
  return {
    /** Rounds by what they pay, in millionths of the wager. */
    totals,
    rounds,
    rtp: paid / rounds / 1e6,
    hitRate: hits / rounds,
  };
}

/**
 * The payouts for which no paying round turns up. It plays random rounds, then
 * rounds with one line's award in place, for games too large to count. All
 * payouts are in millionths of the wager.
 */
export function payoutsNotFound(game: LineGame, payouts: readonly number[]) {
  const { symbols, strips, lines, stops, play } = table(game);
  const missing = new Set(payouts);
  let state = 1;
  const below = (size: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % size;
  };
  const spin = () => {
    strips.forEach((strip, reel) => (stops[reel] = below(strip.length)));
  };
  const check = () => missing.delete(Math.min(play(), game.cap));
  for (let round = 0; round < 20_000; round++) {
    spin();
    check();
  }
  for (const { symbolId, count } of game.awards) {
    const symbol = symbols.indexOf(symbolId);
    if (missing.size === 0) break;
    for (let round = 0; round < 2_000; round++) {
      spin();
      const rows = lines[below(lines.length)] ?? [];
      strips.slice(0, count).forEach((strip, reel) => {
        const at = strip.flatMap((id, stop) => (id === symbol ? [stop] : []));
        const stop = at[below(at.length)] ?? 0;
        stops[reel] = (stop - (rows[reel] ?? 0) + strip.length) % strip.length;
      });
      check();
    }
  }
  return [...missing];
}
