import {
  playGenerationBucketCue,
  playGenerationSuccessCue,
  unlockAudio,
} from "../preferences/sound-engine";

export function activateSuccessChime() {
  unlockAudio();
}

export function playSuccessChime() {
  playGenerationSuccessCue();
}

export interface BucketChimeOptions {
  readonly gain?: number | undefined;
  readonly duration?: number | undefined;
}

export function playBucketChime(
  frequency: number,
  offsetSeconds = 0,
  options?: BucketChimeOptions,
) {
  playGenerationBucketCue(frequency, offsetSeconds, options);
}
