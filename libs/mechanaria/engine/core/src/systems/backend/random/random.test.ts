import { describe, expect, it } from "vitest";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { random, runRandom } from "./index.ts";
import { createStandInRandom } from "./stand-in/index.ts";

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/backend/systems").find(
    ({ name }) => name === "random",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(random.descriptor);
});

/** Random whose draws are these numbers, of six bytes each. */
function drawing(...draws: number[]) {
  const asked: number[] = [];
  const { system, running } = runRandom((length) => {
    asked.push(length);
    const hex = (draws.shift() ?? 0).toString(16).padStart(length * 2, "0");
    return Uint8Array.from({ length }, (_, at) =>
      Number.parseInt(hex.slice(at * 2, at * 2 + 2), 16),
    );
  });
  return { system, running, asked };
}

describe("a number below a limit", () => {
  const all = 2 ** 48;

  it("draws again where a remainder would favour the low numbers", () => {
    // 2^48 is 1 more than a multiple of 3, so the last draw has no fair place.
    expect(all % 3).toBe(1);
    expect(drawing(all - 2).system.below(3)).toBe(2);
    const again = drawing(all - 1, 4);
    expect(again.system.below(3)).toBe(1);
    expect(again.asked).toEqual([6, 6]);
  });

  it("reaches every number, and only those", () => {
    const { system, running } = createStandInRandom();
    const counts = [0, 0, 0, 0, 0];
    for (let draw = 0; draw < 5000; draw += 1) {
      const value = system.below(5);
      counts[value] = (counts[value] ?? 0) + 1;
    }
    expect(counts).toHaveLength(5);
    // 1000 each, give or take five standard deviations.
    for (const count of counts)
      expect(Math.abs(count - 1000)).toBeLessThan(142);
    expect(running.read("below", { limit: 1 })).toBe(0);
  });

  it.each([0, -1, 1.5, all + 1, Number.NaN])(
    "refuses the limit %s",
    (limit) => {
      expect(() => createStandInRandom().system.below(limit)).toThrow("limit");
    },
  );
});

it("makes ids of 128 bits", () => {
  const { system, asked } = drawing(0xabc);
  expect(system.id()).toBe("00000000000000000000000000000abc");
  expect(asked).toEqual([16]);
});

it("repeats itself for one seed in tests, and differs for another", () => {
  const ids = (seed: number) => {
    const { system } = createStandInRandom(seed);
    return [system.id(), system.id()];
  };
  expect(ids(1)).toEqual(ids(1));
  expect(new Set([...ids(1), ...ids(2)]).size).toBe(4);
});
