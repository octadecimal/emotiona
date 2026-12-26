import type { Json } from "mechanaria-engine-core/contract";
import type { Game } from "mechanaria-engine-core/document";
import type { Lifecycle } from "mechanaria-engine-core/engine";
import type { Readable } from "../readable/index.ts";
import type { SampleRound } from "../rounds/index.ts";
import type { ElementLink } from "../selection/index.ts";

export interface PreviewState {
  /** `old`: the last change could not be built. */
  readonly picture: "none" | "current" | "building" | "old";
  /** Why, also with `none`, when the first build failed. */
  readonly failure?: string;
  /** The id of the round it shows. */
  readonly round?: string;
  readonly lifecycle: Lifecycle;
  readonly playing: boolean;
  /** Where it really is, which can be past the step asked for. */
  readonly step: number;
  readonly steps: number;
  /** As in `win: { settled, shown }`. */
  readonly values: Readonly<
    Record<string, { readonly settled: Json; readonly shown: Json }>
  >;
  /** Scene ids, front first. */
  readonly onStage: readonly string[];
}

export interface Mark {
  readonly element: ElementLink;
  readonly look: "root" | "chosen" | "part" | "selected" | "over";
  readonly label?: string;
}

/** The running game. Nothing is built until both `show` and `showRound` were called. */
export interface Preview extends Readable<PreviewState> {
  /** The first call loads, a later one applies a change. */
  show(game: Game): void;
  /** At step 0 when none is given. */
  showRound(round: SampleRound, step?: number): void;
  jumpTo(step: number): void;
  /** From this step, or from the start when the round is over. */
  play(): void;
  pause(): void;
  /** Replaces the marks before. */
  mark(marks: readonly Mark[]): void;
  onElement(
    listener: (did: "over" | "press", element?: ElementLink) => void,
  ): () => void;
}
