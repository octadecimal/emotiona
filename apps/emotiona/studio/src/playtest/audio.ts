import {
  playPlaytestEnabledCue,
  playPlaytestFeatureEntryCue,
  playPlaytestFeatureStepCue,
  playPlaytestWinCue,
  unlockAudio,
} from "../preferences/sound-engine";

export {
  playPlaytestCascadeClearCue,
  playPlaytestCascadeWinCue,
  playPlaytestGridEffectCue,
  playPlaytestLandTicksCue,
} from "../preferences/sound-engine";

export function unlockPlaytestAudio(): void {
  unlockAudio();
}

export function playAudioEnabledChime(): void {
  playPlaytestEnabledCue();
}

export function playWinChime(isBigWin: boolean): void {
  playPlaytestWinCue(isBigWin);
}

export function playFeatureEntryChime(): void {
  playPlaytestFeatureEntryCue();
}

export function playFeatureStepChime(): void {
  playPlaytestFeatureStepCue();
}
