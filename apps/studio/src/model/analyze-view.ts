import { signal } from "./draft";
import type { StudioDraft } from "./draft";

export const analyzeViews = [
  "Overview",
  "Distribution",
  "Sessions",
  "Symbols & Lines",
  "Features",
  "Pool Diversity",
  "Convergence",
  "Compare Runs",
  "Parameter Sweep",
] as const;
export type AnalyzeView = (typeof analyzeViews)[number];

const analyzeViewSignals = new WeakMap<
  StudioDraft<unknown>,
  ReturnType<typeof signal<AnalyzeView>>
>();

export function analyzeView(draft: StudioDraft<unknown>) {
  const existing = analyzeViewSignals.get(draft);
  if (existing) return existing;
  const view = signal<AnalyzeView>("Overview");
  analyzeViewSignals.set(draft, view);
  return view;
}
