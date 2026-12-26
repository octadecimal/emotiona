import { RunKeepError } from "../runs/history";
import type { KeepRun } from "../runs/run-keep";
import { showUnfinished } from "@slotbench/ui/toast";

/** Says that a Keep or Release failed, if its line is no longer on screen. */
export function reportUnseenKeep(
  keep: KeepRun,
  unseen: () => boolean,
): KeepRun {
  return async (id, kept) => {
    try {
      await keep(id, kept);
    } catch (error) {
      if (!unseen()) throw error;
      const status = error instanceof RunKeepError ? error.status : 0;
      showUnfinished(
        `${kept ? "Keeping" : "Releasing"} the result`,
        kept && status === 404
          ? "This result has already expired."
          : "Try again.",
      );
      // The line must not say it again.
      throw new RunKeepError(status, true);
    }
  };
}
