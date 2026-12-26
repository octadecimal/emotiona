import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { clock, type Clock } from "mechanaria-engine-core/systems/clock";

/** The longest wait of one timer. A longer one would run at once. */
const longest = 2 ** 31 - 1;

/** The clock of a server, which draws no pictures and so has no frames. */
export function createClock(): RunningSystem<Clock> {
  // Unlike the time of day, this never goes back.
  const now = () => performance.timeOrigin + performance.now();
  return {
    contract: clock,
    system: {
      now,
      after(ms, run) {
        if (Number.isNaN(ms)) throw new Error("A wait of NaN ms has no end.");
        let left = Math.ceil(ms);
        let timer: NodeJS.Timeout;
        const wait = () => {
          const part = Math.min(left, longest);
          left -= part;
          timer = setTimeout(left > 0 ? wait : run, part);
        };
        wait();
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
