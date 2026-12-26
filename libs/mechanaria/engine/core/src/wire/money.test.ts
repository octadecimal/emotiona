import { describe, expect, it } from "vitest";
import { samplesIn } from "../document/samples.test-support.ts";
import {
  eventsInMinorUnits,
  recordedRoundSchema,
  toMinorUnits,
} from "./index.ts";

const rounds = new Map(
  samplesIn("valid/wire/recorded-round").map(({ name, json }) => [
    name,
    recordedRoundSchema.parse(json),
  ]),
);
const win = rounds.get("win")!;

describe("a recorded amount in minor units", () => {
  it("is the amount times the bet, divided by the wager", () => {
    expect(toMinorUnits("2000000", "100", "1000000")).toBe("200");
    expect(toMinorUnits("0", "100", "1000000")).toBe("0");
  });

  it("is reported when the bet leaves a fraction, and never rounded", () => {
    expect(toMinorUnits("1500000", "1", "1000000")).toBeUndefined();
    expect(toMinorUnits("1", "999999", "1000000")).toBeUndefined();
  });

  it("is exact for numbers of any size", () => {
    const large = "340282366920938463463374607431768211455";
    expect(toMinorUnits(large, "1000000", "1000000")).toBe(large);
    expect(toMinorUnits(large, "3000000", "1000000")).toBe(
      "1020847100762815390390123822295304634365",
    );
  });
});

describe("the events of a round for the model", () => {
  it("holds every amount in minor units, and everything else as recorded", () => {
    const converted = eventsInMinorUnits(win, "100");
    if (!converted.ok) throw new Error("the sample converts");
    const [, , , , , , , , evaluated, first, second, completed] =
      converted.value;

    expect(evaluated?.payload).toMatchObject({
      candidates: [
        { amount: "200", base: "200", multiplier: "1" },
        { amount: "100", base: "100", multiplier: "1" },
        { amount: "100", base: "100", disposition: "lower-award" },
      ],
    });
    expect(first).toMatchObject({
      delta: "200",
      runningTotal: "200",
      payload: { id: "win-0", requested: "200" },
    });
    expect(second).toMatchObject({ delta: "100", runningTotal: "300" });
    expect(completed).toMatchObject({ delta: "0", runningTotal: "300" });
    expect(converted.value[2]?.payload).toEqual(win.events[2]?.payload);
    expect(win.events[9]?.delta).toBe("2000000");
  });

  it("names each amount that the bet leaves a fraction of", () => {
    const converted = eventsInMinorUnits(
      { ...win, events: win.events.slice(9, 10) },
      "1",
    );
    expect(converted).toMatchObject({ ok: true });

    const half = eventsInMinorUnits(
      { ...win, wager: "4000000", events: win.events.slice(9, 10) },
      "1",
    );
    expect(
      half.ok ? [] : half.problems.map(({ rule, at }) => [rule, at]),
    ).toEqual([
      [23, "events/0/delta"],
      [23, "events/0/runningTotal"],
      [23, "events/0/payload/requested"],
    ]);
  });
});
