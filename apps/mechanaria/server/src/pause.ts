import type { RunningSystem } from "mechanaria-engine-core/contract";
import type { Storage } from "mechanaria-engine-core/systems/backend/storage";

/** The steps of a round after which it can be held. */
export const pausableSteps = [
  "opened",
  "debited",
  "picked",
  "credited",
  "pick-failed",
] as const;
export type PausableStep = (typeof pausableSteps)[number];

/**
 * Storage that holds the first round to record a step right there, for good, so that a
 * person can stop the server in the middle of it. It holds every other round too, which
 * is why it is only for trying things out.
 */
export function pauseAfter(
  step: PausableStep,
  running: RunningSystem<Storage>,
  paused: () => void,
): RunningSystem<Storage> {
  const { system } = running;
  return {
    ...running,
    system: {
      records: () => system.records(),
      async append(record) {
        await system.append(record);
        if (record["step"] !== step) return;
        paused();
        await new Promise<never>(() => {});
      },
    },
  };
}
