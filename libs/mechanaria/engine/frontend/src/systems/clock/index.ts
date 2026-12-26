import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { clock, type Clock } from "mechanaria-engine-core/systems/clock";

/** The clock of a page. Frame listeners stand still while the page is hidden. */
export function createClock(): RunningSystem<Clock> {
  const now = () => performance.timeOrigin + performance.now();
  const listeners = new Set<(now: number) => void>();
  let asked = false;
  // One request for all, so that whatever they change is drawn once.
  const ask = () => {
    if (asked || listeners.size === 0) return;
    asked = true;
    requestAnimationFrame(frame);
  };
  const frame = () => {
    asked = false;
    ask();
    const time = now();
    for (const run of [...listeners]) if (listeners.has(run)) run(time);
  };
  return {
    contract: clock,
    system: {
      now,
      after(ms, run) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      eachFrame(run) {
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
  };
}
