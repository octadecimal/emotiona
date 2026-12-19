import { expect, it, vi } from "vitest";
import {
  generationDeadline,
  observeDiscovery,
  renewGenerationDeadline,
} from "./live-state";
import type { DiscoveryClock } from "./live-state";

it("measures only observed running intervals and identifies a new segment after pause", () => {
  let clock: DiscoveryClock = { elapsed: 0, observedAt: null, segment: 0 };
  clock = observeDiscovery(clock, true, 100);
  clock = observeDiscovery(clock, true, 500);
  expect(clock.elapsed).toBe(400);
  clock = observeDiscovery(clock, false, 600);
  clock = observeDiscovery(clock, false, 5000);
  clock = observeDiscovery(clock, true, 8000);
  expect(clock).toEqual({ elapsed: 400, observedAt: 8000, segment: 1 });
  expect(observeDiscovery(clock, true, 8500).elapsed).toBe(900);
});

it("shares a renewed pause deadline with a tab holding an older copy of the job", () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const owner = "shared-deadline-test";
  const job = { id: "a".repeat(32), seconds: 15 };
  try {
    renewGenerationDeadline(owner, job);
    const duplicatedTab = { ...job };
    expect(generationDeadline(owner, duplicatedTab.id)).toBe(16_000);
    now.mockReturnValue(20_000);
    renewGenerationDeadline(owner, job);
    expect(generationDeadline(owner, duplicatedTab.id)).toBe(35_000);
  } finally {
    now.mockRestore();
    localStorage.removeItem(`emotiona:generation-deadlines:${owner}`);
  }
});
