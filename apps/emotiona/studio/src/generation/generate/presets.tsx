import { InspectorTabs } from "../../stage-kit/inspector-tabs";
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
/**
 * The form's budget with only its rounds changed. The retained number stays,
 * unless there are fewer rounds than that to retain.
 */
export function withRounds(
  current: Budget,
  rounds: number,
): { readonly preset: PresetName | null; readonly budget: Budget } {
  const budget = {
    seedBudget: rounds,
    maxRetained: Math.min(current.maxRetained, rounds),
    seconds: current.seconds,
  };
  const name = budgetName(budget.seedBudget, budget.maxRetained);
  return {
    preset:
      name !== "Custom" && presets[name].seconds === budget.seconds
        ? name
        : null,
    budget,
  };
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

export function GenerateInspectorTabs({
  tabsId,
  railMode,
  hasGap,
  onSelectMode,
}: {
  tabsId: string;
  railMode: RailMode;
  hasGap: boolean;
  onSelectMode: (mode: RailMode) => void;
}) {
  return (
    <InspectorTabs
      ariaLabel="Inspector views"
      tabsId={tabsId}
      value={railMode}
      onChange={onSelectMode}
      options={[
        { value: "bucket", label: "Bucket" },
        {
          value: "run",
          label: (
            <>
              Run
              {hasGap && (
                <span className="generation-r-dot" aria-hidden="true" />
              )}
            </>
          ),
          attributes: { "data-tour": "generate-run-tab" },
        },
        {
          value: "weights",
          label: "Weights",
          attributes: { "data-tour": "generate-weights-toggle" },
        },
      ]}
    />
  );
}
