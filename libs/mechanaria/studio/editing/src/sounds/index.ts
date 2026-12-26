import type { Readable } from "../readable/index.ts";

export interface SoundFiles extends Readable<{ readonly playing?: string }> {
  /** Undefined when the sound has no file. */
  seconds(sound: string): number | undefined;
  play(sound: string): void;
  stop(): void;
}
