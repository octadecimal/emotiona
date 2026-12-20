import { useEffect, useState } from "react";
import type { BudgetLimits, ExtensionSource } from "../recovery";

export const presets = {
  Preview: {
    seedBudget: 512,
    maxRetained: 512,
    seconds: 15,
    shortSeeds: "512",
  },
  Standard: {
    seedBudget: 10_000,
    maxRetained: 2048,
    seconds: 60,
    shortSeeds: "10k",
  },
  Thorough: {
    seedBudget: 100_000,
    maxRetained: 10_000,
    seconds: 180,
    shortSeeds: "100k",
  },
  Exhaustive: {
    seedBudget: 500_000,
    maxRetained: 10_000,
    seconds: 600,
    shortSeeds: "500k",
  },
} as const;

export type PresetName = keyof typeof presets;
export type Budget = BudgetLimits;
export type Preset = PresetName | "Custom";
export type RailMode = "bucket" | "run" | "weights";
export type Extension = ExtensionSource;

export const presetOrder: readonly PresetName[] = [
  "Preview",
  "Standard",
  "Thorough",
  "Exhaustive",
];

export function budgetName(seeds: number, retained?: number) {
  return (
    presetOrder.find(
      (name) =>
        presets[name].seedBudget === seeds &&
        (retained === undefined || presets[name].maxRetained === retained),
    ) ?? "Custom"
  );
}
export function useIsTabletViewport(): boolean {
  const [tablet, setTablet] = useState(
    () =>
      window.matchMedia("(min-width: 641px) and (max-width: 1099px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia(
      "(min-width: 641px) and (max-width: 1099px)",
    );
    const update = () => setTablet(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return tablet;
}

export function useIsPhoneViewport(): boolean {
  const [phone, setPhone] = useState(
    () => window.matchMedia("(max-width: 640px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

export function RailSegmentedSwitcher({
  railMode,
  hasGap,
  onSelectMode,
}: {
  railMode: RailMode;
  hasGap: boolean;
  onSelectMode: (mode: RailMode) => void;
}) {
  return (
    <div
      className="generation-rail-seg"
      role="group"
      aria-label="Inspector views"
    >
      <button
        type="button"
        className={railMode === "bucket" ? "is-on" : undefined}
        aria-pressed={railMode === "bucket"}
        onClick={() => onSelectMode("bucket")}
      >
        Bucket
      </button>
      <button
        type="button"
        className={railMode === "run" ? "is-on" : undefined}
        aria-pressed={railMode === "run"}
        data-tour="generate-run-tab"
        onClick={() => onSelectMode("run")}
      >
        Run
        {hasGap && <span className="generation-r-dot" aria-hidden="true" />}
      </button>
      <button
        type="button"
        className={railMode === "weights" ? "is-on" : undefined}
        aria-pressed={railMode === "weights"}
        aria-expanded={railMode === "weights"}
        data-tour="generate-weights-toggle"
        onClick={() => onSelectMode("weights")}
      >
        Weights
      </button>
    </div>
  );
}
