import type { Address } from "../commands/index.ts";
import type { Readable } from "../readable/index.ts";

export interface ElementLink {
  readonly scene: string;
  readonly element: string;
}

export type Target =
  | { readonly kind: "game" | "math" | "scenes" | "mode-map" | "problems" }
  | { readonly kind: "module"; readonly path: string }
  | { readonly kind: "system"; readonly name: string }
  | { readonly kind: "scene"; readonly scene: string }
  | ({ readonly kind: "element" } & ElementLink)
  | { readonly kind: "sound"; readonly sound: string }
  | { readonly kind: "orchestration" | "block"; readonly at: string };

/** A reference that waits for an element to be picked. */
export interface Pick {
  readonly at: Address;
  readonly title: string;
}

export interface SelectionState {
  readonly selected: Target;
  /** The last one opened, for the view that shows its kind. */
  readonly opened?: Target;
  readonly pick?: Pick;
}

export interface Selection extends Readable<SelectionState> {
  /** While a pick waits, only an element counts, and it answers the pick. */
  select(target: Target): void;
  /** Selects it, and brings the view for it to the front. */
  open(target: Target): void;
  /** False while no view shows it. */
  canOpen(target: Target): boolean;
  startPick(pick: Pick): void;
  cancelPick(): void;
}
