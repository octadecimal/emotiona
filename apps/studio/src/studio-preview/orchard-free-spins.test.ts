import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { retainedOutcomesFloor } from "../generation/generate";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import { featureIndependentWeights } from "./mode-overrides";
import {
  orchardFreeSpins,
  orchardFreeSpinsTourSeedPrefix,
} from "./orchard-free-spins";
import { studioPreviewRegistry } from "./production";

const goldenFixturePath = resolve(
  import.meta.dirname,
  "../../../../crates/emotiona-contract/tests/fixtures/orchard-free-spins.json",
);

describe("orchardFreeSpins fixture", () => {
  it("matches the golden Rust contract fixture", () => {
    const golden = JSON.stringify(
      JSON.parse(readFileSync(goldenFixturePath, "utf8")),
    );
    expect(linesAuthoringJson(orchardFreeSpins)).toBe(golden);
  });

  it("round-trips through decodeLinesDraft and fits the 512/512 Preview floor", () => {
    const decoded = decodeLinesDraft(structuredClone(orchardFreeSpins));
    expect(decoded.freeSpins).toEqual(orchardFreeSpins.freeSpins);
    expect(featureIndependentWeights(decoded)).toEqual(
      featureIndependentWeights(orchardFreeSpins),
    );

    const ledger = buildAllocationLedger(orchardFreeSpins.targets);
    expect(ledger.unresolved.numerator).toBe(0n);
    expect(ledger.contribution).toEqual({ numerator: 24n, denominator: 25n });
    expect(retainedOutcomesFloor(orchardFreeSpins.targets)).toBeLessThanOrEqual(
      512,
    );
  });

  it("pins a valid 24-byte deterministic tour seed prefix", () => {
    expect(orchardFreeSpinsTourSeedPrefix).toHaveLength(24);
    for (const byte of orchardFreeSpinsTourSeedPrefix) {
      expect(Number.isInteger(byte)).toBe(true);
      expect(byte).toBeGreaterThanOrEqual(0);
      expect(byte).toBeLessThanOrEqual(255);
    }
  });

  it("is registered as a Welcome template in studioPreviewRegistry", () => {
    const entry = studioPreviewRegistry.sources.find(
      (source) => source.id === "orchard-free-spins",
    );
    expect(entry).toMatchObject({
      id: "orchard-free-spins",
      kind: "template",
      name: "Orchard Free Spins",
    });
    expect(entry?.input()).toBe(orchardFreeSpins);
  });
});
