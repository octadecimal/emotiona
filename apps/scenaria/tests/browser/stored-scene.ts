import { expect } from '@playwright/test';

// The editor can still show the previous "Saved" label when an action queues
// a write. Capture the stored revision before the action and wait for it to move.
export async function saveScene(read: () => { revisionId: string }, action: () => Promise<unknown>) {
  const previous = read().revisionId;
  await action();
  await expect.poll(() => read().revisionId).not.toBe(previous);
}
