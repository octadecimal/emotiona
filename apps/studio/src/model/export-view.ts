import { signal } from "./draft";
import type { StudioDraft } from "./draft";

export const exportViews = [
  "Readiness",
  "Package",
  "PAR sheet",
  "Round replay",
] as const;
export type ExportView = (typeof exportViews)[number];

const exportViewSignals = new WeakMap<
  StudioDraft<unknown>,
  ReturnType<typeof signal<ExportView>>
>();

export function exportView(draft: StudioDraft<unknown>) {
  const existing = exportViewSignals.get(draft);
  if (existing) return existing;
  const view = signal<ExportView>("Readiness");
  exportViewSignals.set(draft, view);
  return view;
}
