import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

it("draws no pictures, so it has no frames", () => {
  let frames = 0;
  const stop = createClock().system.eachFrame(() => frames++);
  vi.advanceTimersByTime(1000);
  stop();
  expect([frames, vi.getTimerCount()]).toEqual([0, 0]);
});
