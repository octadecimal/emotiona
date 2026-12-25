import { signal } from "./draft";
import type { StudioDraft } from "./draft";
import type { LinesDraft } from "./lines-draft";

export const gameViews = [
  "Overview",
  "Symbols",
  "Reels",
  "Paytable",
  "Paylines",
  "Win Rules",
  "Features",
  "Theme",
] as const;
export type GameView = (typeof gameViews)[number];

const views = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<GameView>>
>();

export function gameView(draft: StudioDraft<LinesDraft>) {
  const existing = views.get(draft);
  if (existing) return existing;
  const view = signal<GameView>("Overview");
  views.set(draft, view);
  return view;
}
