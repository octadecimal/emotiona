import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { clock, type Clock } from "mechanaria-engine-core/systems/clock";

type Timer = ReturnType<typeof setTimeout>;

/** With more milliseconds than this, `setTimeout` does not wait at all. */
const longestTimer = 2 ** 31 - 1;

export interface PageClock extends RunningSystem<Clock> {
  /** Drops every wait and every frame listener, for good. */
  readonly stop: () => void;
}

/** The clock of a page. Frame listeners stand still while the page is hidden. */
export function createClock(): PageClock {
  const now = () => performance.timeOrigin + performance.now();
  const listeners = new Set<(now: number) => void>();
  const timers = new Set<Timer>();
  let stopped = false;
  let asked: number | undefined;
  // One request for all, so that whatever they change is drawn once.
  const ask = () => {
    if (asked !== undefined || listeners.size === 0) return;
    asked = requestAnimationFrame(frame);
  };
  const frame = () => {
    asked = undefined;
    ask();
    const time = now();
    for (const run of [...listeners]) if (listeners.has(run)) run(time);
  };
  return {
    contract: clock,
    system: {
      now,
      after(ms, run) {
        if (stopped) return () => {};
        let timer: Timer;
        const wait = (left: number) => {
          const next = Math.min(left, longestTimer);
          timer = setTimeout(() => {
            timers.delete(timer);
            if (left > next) wait(left - next);
            else run();
          }, next);
          timers.add(timer);
        };
        wait(ms);
        return () => {
          clearTimeout(timer);
          timers.delete(timer);
        };
      },
      eachFrame(run) {
        if (stopped) return () => {};
        const listener = (time: number) => run(time);
        listeners.add(listener);
        ask();
        return () => listeners.delete(listener);
      },
    },
    running: createRunning(clock.descriptor, () => ({
      triggers: {},
      reads: { now },
    })),
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      listeners.clear();
      if (asked !== undefined) cancelAnimationFrame(asked);
      asked = undefined;
    },
  };
}
