import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClock } from "./index.ts";

const frameTime = 16;
const nextFrame = () => vi.advanceTimersByTime(frameTime);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (run: () => void) =>
    setTimeout(run, frameTime),
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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

it("gives each listener every frame until it stops", () => {
  const { system } = createClock();
  const ran: string[] = [];
  const stopFirst = system.eachFrame(() => ran.push("first"));
  const stopSecond = system.eachFrame(() => {
    ran.push("second");
    stopFirst();
  });
  nextFrame();
  nextFrame();
  expect(ran).toEqual(["first", "second", "second"]);
  stopSecond();
  nextFrame();
  expect(vi.getTimerCount()).toBe(0);
  system.eachFrame(() => ran.push("later"));
  nextFrame();
  expect(ran.at(-1)).toBe("later");
});

it("asks for one frame at a time when a listener stops and another starts", () => {
  const { system } = createClock();
  const stop = system.eachFrame(() => {});
  stop();
  let frames = 0;
  system.eachFrame(() => frames++);
  nextFrame();
  expect(frames).toBe(1);
});

it("runs nothing after it was stopped", () => {
  const { system, stop } = createClock();
  const ran: string[] = [];
  const start = () => {
    system.after(50, () => ran.push("wait"));
    system.eachFrame(() => ran.push("frame"));
  };
  start();
  stop();
  expect(vi.getTimerCount()).toBe(0);
  start();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(300);
  expect(ran).toEqual([]);
  stop();
});

it("can be stopped by a listener, in the middle of a frame", () => {
  const { system, stop } = createClock();
  const ran: string[] = [];
  system.eachFrame(() => {
    ran.push("first");
    stop();
  });
  system.eachFrame(() => ran.push("second"));
  nextFrame();
  nextFrame();
  expect(ran).toEqual(["first"]);
  expect(vi.getTimerCount()).toBe(0);
});

it("waits longer than a timer of the page can", () => {
  const { system } = createClock();
  const month = 30 * 24 * 60 * 60 * 1000;
  const start = system.now();
  const ran: number[] = [];
  system.after(month, () => ran.push(system.now() - start));
  const callOff = system.after(month, () => ran.push(-1));
  vi.advanceTimersByTime(month - 1);
  expect(ran).toEqual([]);
  // It is called off after its first timer ran out.
  callOff();
  vi.advanceTimersByTime(1);
  expect(ran).toEqual([month]);
  expect(vi.getTimerCount()).toBe(0);
  system.after(month, () => ran.push(-2));
  vi.advanceTimersByTime(month - 1);
  expect(vi.getTimerCount()).toBe(1);
});
