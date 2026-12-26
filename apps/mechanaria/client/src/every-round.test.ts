import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyArchive } from "@emotiona/consumer";
import { mustPass } from "mechanaria-engine-core/contract";
import {
  checkRecordedRound,
  toMinorUnits,
  type RecordedRound,
} from "mechanaria-engine-core/wire";
import { describe, expect, it } from "vitest";
import { game, openHeadless, settle } from "./game.test-support.ts";

const verified = verifyArchive(
  readFileSync(
    fileURLToPath(
      import.meta.resolve("mechanaria-pocket-lines/math/pocket-lines.tar"),
    ),
  ),
);
if (!verified.ok) throw new Error(verified.error.message);
const { archive } = verified;
if (archive.kind !== "run-package") throw new Error("It has no rounds.");
const rounds = archive.rounds.map((round, index) =>
  mustPass(`Round ${index}`, checkRecordedRound(round)),
);

const betLevels = ["100", "200", "500", "1000"];
const session = {
  sessionId: "a".repeat(32),
  balance: "100000",
  currency: "EUR",
  language: "en",
  rules: { betLevels, minimumSpinMs: 0, autoplay: false, turbo: false },
};
const spinButton = { scene: "pocket-table", element: "spin-button" };
const inEuros = new Intl.NumberFormat("en", {
  style: "currency",
  currency: session.currency,
});
const euros = (amount: number) => inEuros.format(amount / 100);

/** The game with a server that plays these rounds, one after the other. */
async function open(...next: RecordedRound[]) {
  let balance = Number(session.balance);
  const opened = openHeadless((path, message) => {
    if (path === "/api/session") return Promise.resolve(session);
    const { requestId, bet } = message as Record<string, string>;
    const round = next.shift();
    if (!round || !requestId || !bet) throw new Error("There is no round.");
    balance +=
      Number(toMinorUnits(round.total, bet, round.wager)) - Number(bet);
    return Promise.resolve({
      outcome: "settled",
      requestId,
      bet,
      balance: String(balance),
      round,
    });
  });
  const { network, engine, read, until, input } = opened;
  network.start(engine);
  await until(() => read("lifecycle") === "idle");
  return {
    ...opened,
    balance: () => balance,
    spin: async () => {
      input.press(spinButton);
      await until(() => read("lifecycle") === "presenting");
    },
    untilIdle: () => until(() => read("lifecycle") === "idle"),
  };
}

/** An effect may ring on after the round. A loop has to be ended. */
const loops = (playing: readonly string[]) =>
  playing.filter((id) => game.sounds[id]?.loops);

/** The grid that the math recorded last in a round. */
const gridOf = ({ events }: RecordedRound) =>
  events.flatMap(({ payload }) =>
    payload.kind === "grid-revealed" ? [payload.columns] : [],
  )[0];
const winOf = ({ total, wager }: RecordedRound, bet: number) =>
  (Number(total) * bet) / Number(wager);

it("is made for this package", () => {
  expect(archive.mathHash).toBe(game.math.identity);
  expect(rounds).toHaveLength(63);
});

it.each(rounds.map((round, index) => [index, round] as const))(
  "shows what is settled at the end of round %i",
  async (_, round) => {
    const { spin, untilIdle, read, readout, failures, balance, audio } =
      await open(round);
    await spin();
    // The bet has left, and no win has come yet.
    expect(readout("balance")).toBe("€999.00");
    expect(readout("win")).toBe("");
    await untilIdle();
    for (const name of ["bet", "balance", "win"]) {
      expect([name, read(`shown.${name}`)]).toEqual([
        name,
        read(`settled.${name}`),
      ]);
    }
    const win = winOf(round, 100);
    expect(read("shown.win")).toBe(String(win));
    expect(balance()).toBe(99_900 + win);
    expect(readout("balance")).toBe(euros(99_900 + win));
    expect(readout("win")).toBe(win === 0 ? "" : euros(win));
    expect(read("shown.grid")).toEqual(gridOf(round));
    expect(loops(audio.playing())).toEqual([]);
    expect(failures).toEqual([]);
  },
);

describe("a skip", () => {
  const first = (isSo: (round: RecordedRound) => boolean) => {
    const found = rounds.find(isSo);
    if (!found) throw new Error("There is no such round.");
    return found;
  };
  const most = rounds.reduce((one, other) =>
    other.events.length > one.events.length ? other : one,
  );
  it.each([
    ["a loss", first(({ total }) => total === "0")],
    ["a win", first(({ total }) => total !== "0")],
    ["the round with the most events", most],
  ])("ends %s in the same place, at every step", async (_, round) => {
    const walked = await open(round);
    await walked.spin();
    await walked.untilIdle();
    for (let step = 0; step < round.events.length; step += 1) {
      const { spin, until, untilIdle, read, all, input, readout, ...rest } =
        await open(round);
      await spin();
      await until(() => (read("round.cursor") as number) >= step);
      // The same button as the spin. The last steps may end at once.
      if (read("lifecycle") === "presenting") input.press(spinButton);
      await until(() => read("lifecycle") === "idle");
      await untilIdle();
      expect(all()).toEqual(walked.all());
      for (const name of ["balance", "bet", "win"] as const) {
        expect(readout(name)).toBe(walked.readout(name));
      }
      expect([step, loops(rest.audio.playing()), rest.failures]).toEqual([
        step,
        [],
        [],
      ]);
    }
  });
});

it("plays every round in one session, and the money adds up", async () => {
  const { spin, read, input, failures, balance } = await open(...rounds);
  for (const round of rounds) {
    const before = balance();
    await spin();
    input.press(spinButton);
    await settle();
    expect(read("lifecycle")).toBe("idle");
    expect(balance()).toBe(before - 100 + winOf(round, 100));
    expect(read("shown.balance")).toBe(String(balance()));
  }
  expect(failures).toEqual([]);
});
