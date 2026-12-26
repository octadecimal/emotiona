import type { Checked } from "mechanaria-engine-core/contract";
import type { World } from "mechanaria-engine-core/document";
import type { MathFacts } from "mechanaria-engine-core/math";
import type { StudioDocument } from "../document/index.ts";
import type { Preview } from "../preview/index.ts";
import type { Readable } from "../readable/index.ts";
import type { SampleRound } from "../rounds/index.ts";
import type { StudioScene } from "../scenes/index.ts";
import type { Selection, Target } from "../selection/index.ts";
import type { SoundFiles } from "../sounds/index.ts";
import type { Storage } from "../storage/index.ts";

/** The one object that holds everything. Every view gets it as its only input. */
export interface Studio {
  readonly document: StudioDocument;
  readonly selection: Selection;
  /** By scene id. */
  readonly scenes: Readable<Readonly<Record<string, StudioScene>>>;
  readonly rounds: readonly SampleRound[];
  readonly sounds: SoundFiles;
  readonly preview: Preview;
}

/** What `openStudio` takes. */
export interface StudioParts {
  readonly storage: Storage;
  readonly scenes: Studio["scenes"];
  readonly rounds: Studio["rounds"];
  readonly sounds: SoundFiles;
  readonly preview: Preview;
  readonly math: MathFacts;
  /** What the libraries and the systems publish. */
  readonly world: World;
  canOpen(target: Target): boolean;
}

/**
 * Resolves with the reasons when the file cannot be read or does not pass `checkGame`. A
 * game with any other error opens and lists it.
 */
export type OpenStudio = (parts: StudioParts) => Promise<Checked<Studio>>;
