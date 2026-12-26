import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClock } from "./index.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("runs a wait once, and calls one off", () => {
  const { system, running } = createClock();
  const start = system.now();
  const ran: number[] = [];
  system.after(100, () => ran.push(system.now() - start));
  system.after(50, () => ran.push(-1))();
  vi.advanceTimersByTime(300);
  expect(ran).toEqual([100]);
  expect(running.read("now")).toBe(start + 300);
});

describe("a wait that is longer than a timer can be", () => {
  const longest = 2 ** 31 - 1;
  it.each([longest, longest + 1, 3 * longest + 5])(
    "of %s ms runs once, when it is over",
    (ms) => {
      let ran = 0;
      createClock().system.after(ms, () => ran++);
      vi.advanceTimersByTime(ms - 1);
      expect(ran).toBe(0);
      vi.advanceTimersByTime(1);
      expect(ran).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("can be called off in any part", () => {
    let ran = 0;
    const callOff = createClock().system.after(2 * longest, () => ran++);
    vi.advanceTimersByTime(longest + 1);
    callOff();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(2 * longest);
    expect(ran).toBe(0);
  });
});

it("never runs early for a part of a millisecond, and refuses what is no time", () => {
  const { system } = createClock();
  let ran = 0;
  system.after(1.5, () => ran++);
  vi.advanceTimersByTime(1);
  expect(ran).toBe(0);
  vi.advanceTimersByTime(1);
  expect(ran).toBe(1);
  expect(() => system.after(Number.NaN, () => ran++)).toThrow("NaN");
});

it("draws no pictures, so it has no frames", () => {
  let frames = 0;
  const stop = createClock().system.eachFrame(() => frames++);
  vi.advanceTimersByTime(1000);
  stop();
  expect([frames, vi.getTimerCount()]).toEqual([0, 0]);
});
