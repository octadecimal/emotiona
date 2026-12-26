import type { RunningSystem } from "../../../../contract/index.ts";
import { runStorage, type Storage, type StoredRecord } from "../index.ts";

/** Storage for tests, which forgets everything when the process ends. */
export interface StandInStorage extends RunningSystem<Storage> {
  /** The next record is not written, as when the disk is full. */
  failNext(reason: Error): void;
}

/** Give it the records of another to see what a restart would find. */
export function createStandInStorage(
  records: readonly StoredRecord[] = [],
): StandInStorage {
  let next: Error | undefined;
  return {
    ...runStorage(records, () => {
      const reason = next;
      next = undefined;
      return reason ? Promise.reject(reason) : Promise.resolve();
    }),
    failNext(reason) {
      next = reason;
    },
  };
}
