import { expect, it } from "vitest";
import { createStandInClock } from "./index.ts";

it("runs what falls due in order, at its own time", () => {
  const clock = createStandInClock(1000);
  const { system } = clock;
  const ran: [string, number][] = [];
  const note = (name: string) => () => void ran.push([name, system.now()]);
  system.after(30, note("late"));
  system.after(10, () => {
    note("early")();
    system.after(5, note("nested"));
  });
  system.after(10, note("same time"));
  clock.advance(9);
  expect(ran).toEqual([]);
  clock.advance(21);
  expect(ran).toEqual([
    ["early", 1010],
    ["same time", 1010],
    ["nested", 1015],
    ["late", 1030],
  ]);
  expect(clock.running.read("now")).toBe(1030);
});

it("calls off a wait", () => {
  const clock = createStandInClock();
  let ran = false;
  const cancel = clock.system.after(10, () => (ran = true));
  expect(clock.waiting()).toBe(1);
  cancel();
  clock.advance(100);
  expect([ran, clock.waiting()]).toEqual([false, 0]);
});

it("gives frames until told to stop, also from inside a frame", () => {
  const clock = createStandInClock();
  const frames: number[] = [];
  const stop = clock.system.eachFrame((now) => {
    frames.push(now);
    if (frames.length === 3) stop();
  });
  clock.advance(1000);
  expect(frames).toEqual([16, 32, 48]);
  expect(clock.waiting()).toBe(0);
});
