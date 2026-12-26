// What a waiting chat proposal shows outside the chat: its preview, the change
// being pointed at, and the cells the last one applied changed. It sits here
// because the paytable and Targets may not import the chat. Nothing in it
// touches the draft.

import { signal } from "./draft";
import type { StudioDraft } from "./draft";
import type { LinesDraft } from "./lines-draft";

export interface ProposedAward {
  readonly modeId: string;
  readonly symbolId: string;
  readonly count: number;
  /**
   * Null when there is no award. Equal to after when the change only locks the
   * award.
   */
  readonly before: string | null;
  readonly after: string | null;
}

export interface ProposalPreview {
  readonly id: number;
  readonly title: string;
  /** The game changed since Studio computed it, so no value is shown. */
  readonly stale: boolean;
  readonly awards: readonly ProposedAward[];
  /** The draft after Apply, for Targets. Null when its targets don't change. */
  readonly targets: LinesDraft | null;
  /** Asked about before apply(), as the panels do. */
  readonly payoutWarnings: readonly string[];
  apply(): void;
  end(): void;
  recalculate(): Promise<void>;
}

/** The change a pointer or the keyboard is on in a proposal. */
export type Highlight =
  | {
      readonly kind: "award";
      readonly modeId: string;
      readonly symbolId: string;
      readonly count: number;
      readonly to: string;
    }
  | {
      readonly kind: "range";
      /** Counted as the payout mix does, with -1 for no win. */
      readonly range: number;
      readonly to: string;
    };

export interface ChangedCells {
  /** The revision the change made. A later one forgets it. */
  readonly revision: number;
  readonly awards: ReadonlySet<string>;
}

export const changedKey = (modeId: string, symbolId: string, count: number) =>
  JSON.stringify([modeId, symbolId, count]);

/** One signal for each open draft, for what two parts of Studio share. */
export function perDraft<T>(initial: T) {
  const signals = new WeakMap<object, ReturnType<typeof signal<T>>>();
  return <Draft>(draft: StudioDraft<Draft>) => {
    let found = signals.get(draft);
    if (!found) signals.set(draft, (found = signal<T>(initial)));
    return found;
  };
}

export const previewOf = perDraft<ProposalPreview | null>(null);
export const highlightOf = perDraft<Highlight | null>(null);
export const changedOf = perDraft<ChangedCells | null>(null);
