import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  moduleDescriptorSchema,
  type Data,
  type Json,
  type ModuleContext,
} from "mechanaria-engine-core/contract";
import { runRandom } from "mechanaria-engine-core/systems/backend/random";
import { createStandInRandom } from "mechanaria-engine-core/systems/backend/random/stand-in";
import {
  recordedRoundSchema,
  type RecordedRound,
} from "mechanaria-engine-core/wire";
import { describe, expect, it } from "vitest";
import {
  createRoundPicker,
  mustPayWholeUnits,
  type MathPackage,
} from "./index.ts";

// The packages themselves are tested in the server app, which may read the game's.
const samples = join(
  import.meta.dirname,
  "../../../../engine/core/schemas/samples/valid",
);
const sample = (path: string) =>
  JSON.parse(readFileSync(join(samples, path), "utf8")) as Json;
const win = recordedRoundSchema.parse(sample("wire/recorded-round/win.json"));

const run = (pick: MathPackage["pick"], { system } = createStandInRandom()) => {
  const context: ModuleContext = {
    settings: {},
    references: {},
    model: { read: () => null, subscribe: () => () => {} },
    word: (key) => key,
    system: <System>() => system as System,
  };
  const running = createRoundPicker({ pick }).create(context);
  const events: (readonly [string, Data])[] = [];
  running.listen((event, data) => events.push([event, data]));
  return { running, events };
};

it("replaces its draft among the samples of the core", () => {
  expect(
    moduleDescriptorSchema.parse(sample("backend/modules/round-picker.json")),
  ).toEqual(createRoundPicker({ pick: () => win }).descriptor);
});

describe("a pick", () => {
  it("hands on the round exactly as the math wrote it", async () => {
    const asked: number[] = [];
    const random = runRandom((length) => {
      asked.push(length);
      return new Uint8Array(length);
    });
    const { running, events } = run((bytes) => {
      bytes(3);
      return win;
    }, random);
    const data = { outcome: "done", recorded: win };
    expect(await running.call("pick")).toEqual(data);
    expect(events).toEqual([["picked", data]]);
    // The draws come from the random system.
    expect(asked).toEqual([3]);
  });

  it("answers with a failure, so that the bet can be given back", async () => {
    const { running, events } = run(() => {
      throw new Error("no more numbers");
    });
    expect(await running.call("pick")).toEqual({ outcome: "failed" });
    expect(events).toEqual([
      ["failed", { reason: "no more numbers" }],
      ["picked", { outcome: "failed" }],
    ]);
  });
});

describe("the bet levels", () => {
  /** A round that pays one and a half times the bet. */
  const half: RecordedRound = {
    ...win,
    total: "1500000",
    events: win.events.map((event) => ({
      ...event,
      runningTotal: event.runningTotal === "0" ? "0" : "1500000",
    })),
  };

  it("are fine when every amount of every round is whole", () => {
    expect(() =>
      mustPayWholeUnits({ rounds: [win] }, ["1", "7"]),
    ).not.toThrow();
    expect(() =>
      mustPayWholeUnits({ rounds: [half] }, ["2", "10"]),
    ).not.toThrow();
  });

  it("are refused when one leaves a fraction in any round", () => {
    expect(() =>
      mustPayWholeUnits({ rounds: [win, half] }, ["2", "5"]),
    ).toThrow(
      /^The bet level 5 cannot be offered\. In round 1 .*fraction of 1500000/,
    );
  });
});
