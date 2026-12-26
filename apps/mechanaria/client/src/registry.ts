import { button } from "mechanaria-button-frontend";
import { counter } from "mechanaria-counter-frontend";
import type { Registry } from "mechanaria-engine-core/contract";
import { hud } from "mechanaria-hud-frontend";
import { label } from "mechanaria-label-frontend";
import { reelSet } from "mechanaria-reel-set-frontend";
import { reels } from "mechanaria-reels-frontend";
import { symbols } from "mechanaria-symbols-frontend";
import { winHighlight } from "mechanaria-win-highlight-frontend";
import { winPresentation } from "mechanaria-win-presentation-frontend";

/** Every module and group library of the client. A document links only to these. */
export const registry: Registry = [
  reels,
  symbols,
  reelSet,
  winHighlight,
  counter,
  winPresentation,
  button,
  label,
  hud,
];
