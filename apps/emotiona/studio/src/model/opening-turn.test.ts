import { expect, it, vi } from "vitest";
import { untilTurnEnds } from "./opening-turn";

it("ends at once, without starting the work, after its turn", async () => {
  const work = vi.fn(() => new Promise<void>(() => {}));
  await untilTurnEnds(AbortSignal.abort(), work);
  expect(work).not.toHaveBeenCalled();
});

it("ends with its turn while the work goes on", async () => {
  const turn = new AbortController();
  const ended = untilTurnEnds(turn.signal, () => new Promise(() => {}));
  turn.abort();
  await expect(ended).resolves.toBeUndefined();
});

it.each([
  ["succeeds", () => Promise.resolve()],
  ["fails", () => Promise.reject(new Error("Offline"))],
])("stops listening to its turn once the work %s", async (outcome, work) => {
  const { signal } = new AbortController();
  const added = vi.spyOn(signal, "addEventListener");
  const removed = vi.spyOn(signal, "removeEventListener");
  const ended = untilTurnEnds(signal, work);
  if (outcome === "fails") await expect(ended).rejects.toThrow("Offline");
  else await ended;
  await Promise.resolve();
  expect(added).toHaveBeenCalledOnce();
  expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0]![1]);
});
