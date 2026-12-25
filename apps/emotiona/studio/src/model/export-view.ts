import { signal } from "./draft";
import type { StudioDraft } from "./draft";
import type { StageActions } from "./registry";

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

type ExportChrome = {
  readonly actions: StageActions;
  readonly subtitle: string;
};

const exportChromeSignals = new WeakMap<
  StudioDraft<unknown>,
  ReturnType<typeof signal<ExportChrome | undefined>>
>();

export function exportChrome(draft: StudioDraft<unknown>) {
  const existing = exportChromeSignals.get(draft);
  if (existing) return existing;
  const chrome = signal<ExportChrome | undefined>(undefined);
  exportChromeSignals.set(draft, chrome);
  return chrome;
}
