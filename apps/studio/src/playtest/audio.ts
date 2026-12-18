import {
  activateSuccessChime,
  playBucketChime,
} from "../playback/success-chime";

function playChimeSequence(
  frequencies: readonly number[],
  durationSeconds = 0.14,
): void {
  frequencies.forEach((frequency, index) => {
    playBucketChime(frequency, index * 0.06, {
      gain: 0.06,
      duration: durationSeconds,
    });
  });
}

export function unlockPlaytestAudio(): void {
  activateSuccessChime();
}

export function playAudioEnabledChime(): void {
  unlockPlaytestAudio();
  playChimeSequence([523.25, 659.25], 0.12);
}

export function playWinChime(isBigWin: boolean): void {
  playChimeSequence(isBigWin ? [523.25, 659.25, 783.99] : [440, 554.37], 0.14);
}

export function playFeatureEntryChime(): void {
  playChimeSequence([523.25, 659.25, 783.99, 1046.5], 0.22);
}

export function playFeatureStepChime(): void {
  playChimeSequence([587.33, 880], 0.14);
}
