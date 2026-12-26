import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { clock, type Clock } from "mechanaria-engine-core/systems/clock";

/** The clock of a server, which draws no pictures and so has no frames. */
export function createClock(): RunningSystem<Clock> {
  // Unlike the time of day, this never goes back.
  const now = () => performance.timeOrigin + performance.now();
  return {
    contract: clock,
    system: {
      now,
      after(ms, run) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      eachFrame: () => () => {},
    },
    running: createRunning(clock.descriptor, () => ({
      triggers: {},
      reads: { now },
    })),
  };
}
