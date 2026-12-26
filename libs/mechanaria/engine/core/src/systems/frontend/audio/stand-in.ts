import type { Running } from "../../../contract/index.ts";
import type { Clock } from "../../clock/index.ts";
import { createStandInStage } from "../stage/index.ts";
import {
  runAudio,
  type AudioRun,
  type SceneSounds,
  type SoundBank,
} from "./run-audio.ts";

/** An audio system for tests, which makes no sound and remembers everything. */
export interface StandInAudio extends AudioRun {
  /** The ids of all that has started so far. */
  readonly started: () => readonly string[];
}

/** It may make a sound from the start. A sound that does not loop takes a second. */
export function createStandInAudio(
  clock: Clock,
  bank: SoundBank,
  {
    scenes = {},
    stage = createStandInStage(clock, {}).running,
    missing = [],
  }: {
    readonly scenes?: SceneSounds;
    readonly stage?: Running;
    /** The sounds that have no file. */
    readonly missing?: readonly string[];
  } = {},
): StandInAudio {
  const started: string[] = [];
  const run = runAudio({
    bank,
    scenes,
    stage,
    play(id, { loops }, ended) {
      if (missing.includes(id)) return undefined;
      started.push(id);
      return { stop: loops ? () => {} : clock.after(1000, ended) };
    },
  });
  run.allow(true);
  return { ...run, started: () => started };
}
