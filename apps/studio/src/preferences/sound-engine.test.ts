import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isCategoryAudible,
  playBucketTone,
  playCue,
  playGenerationBucketCue,
  playGenerationSuccessCue,
  playOptimizeBreakthroughCue,
  playOptimizeHoldoutVerifiedCue,
  playOptimizeTargetReachedCue,
  playPlaytestEnabledCue,
  playPlaytestFeatureEntryCue,
  playPlaytestFeatureStepCue,
  playPlaytestWinCue,
  playTestChime,
  resetAudioEngineForTests,
  scaleGainForVolume,
  unlockAudio,
} from "./sound-engine";
import { updatePreferences } from "./store";

interface RecordedOscillator {
  type: OscillatorType;
  frequencies: Array<{ value: number; time: number }>;
  starts: number[];
  stops: number[];
}

interface RecordedGain {
  values: Array<{ value: number; time: number }>;
  ramps: Array<{ value: number; time: number }>;
}

function installFakeAudioContext(initialState: AudioContextState = "running") {
  const oscillators: RecordedOscillator[] = [];
  const gains: RecordedGain[] = [];
  const resume = vi.fn<() => Promise<void>>();
  let instances = 0;

  class FakeAudioContext {
    state: AudioContextState = initialState;
    currentTime = 10;
    destination = {};
    constructor() {
      instances += 1;
    }
    createOscillator() {
      const record: RecordedOscillator = {
        type: "sine",
        frequencies: [],
        starts: [],
        stops: [],
      };
      oscillators.push(record);
      return {
        get type() {
          return record.type;
        },
        set type(next: OscillatorType) {
          record.type = next;
        },
        frequency: {
          setValueAtTime(value: number, time: number) {
            record.frequencies.push({ value, time });
          },
        },
        connect: vi.fn(),
        start(time: number) {
          record.starts.push(time);
        },
        stop(time: number) {
          record.stops.push(time);
        },
      };
    }
    createGain() {
      const record: RecordedGain = { values: [], ramps: [] };
      gains.push(record);
      return {
        gain: {
          setValueAtTime(value: number, time: number) {
            record.values.push({ value, time });
          },
          exponentialRampToValueAtTime(value: number, time: number) {
            record.ramps.push({ value, time });
          },
        },
        connect: vi.fn(),
      };
    }
    resume() {
      this.state = "running";
      return resume();
    }
  }

  resume.mockResolvedValue(undefined);
  vi.stubGlobal("AudioContext", FakeAudioContext);

  return {
    oscillators,
    gains,
    resume,
    getInstances: () => instances,
  };
}

describe("sound-engine", () => {
  afterEach(() => {
    resetAudioEngineForTests();
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("computes perceptual gain scaling clamped to [0.0001, 0.18]", () => {
    expect(scaleGainForVolume(0.085, 0.7)).toBeCloseTo(
      0.085 * Math.pow(0.7, 1.6),
      6,
    );
    expect(scaleGainForVolume(0.5, 1)).toBe(0.18);
    expect(scaleGainForVolume(0.0001, 0.01)).toBe(0.0001);
  });

  it("short-circuits with zero oscillators when master is muted, volume is zero, or category is disabled", () => {
    const mock = installFakeAudioContext("running");

    // Default has optimization disabled.
    expect(isCategoryAudible("optimization")).toBe(false);
    playOptimizeBreakthroughCue(0);
    playOptimizeHoldoutVerifiedCue();
    playOptimizeTargetReachedCue();
    expect(mock.oscillators).toHaveLength(0);
    expect(mock.getInstances()).toBe(0);

    // Master mute blocks all categories AND test chime.
    updatePreferences({
      sound: { enabled: false, categories: { optimization: true } },
    });
    expect(isCategoryAudible("playtest")).toBe(false);
    expect(isCategoryAudible("generation")).toBe(false);
    expect(isCategoryAudible("optimization")).toBe(false);
    playPlaytestWinCue(true);
    playGenerationBucketCue(523.25);
    playGenerationSuccessCue();
    playOptimizeTargetReachedCue();
    playTestChime();
    expect(mock.oscillators).toHaveLength(0);

    // Master enabled with volume 0 also creates zero oscillators.
    updatePreferences({ sound: { enabled: true, volume: 0 } });
    playPlaytestWinCue(false);
    playTestChime();
    expect(mock.oscillators).toHaveLength(0);
  });

  it("reuses a single AudioContext singleton and scales gain perceptually", () => {
    const mock = installFakeAudioContext("running");
    updatePreferences({ sound: { enabled: true, volume: 0.5 } });

    playBucketTone("generation", 523.25, 0.25, { gain: 0.085, duration: 0.55 });
    playGenerationSuccessCue();

    expect(mock.getInstances()).toBe(1);
    expect(mock.oscillators).toHaveLength(3);
    expect(mock.oscillators[0]?.starts).toEqual([10.25]);
    expect(mock.oscillators[0]?.stops[0]).toBeCloseTo(10.81, 6);
    expect(mock.gains[0]?.ramps[0]?.value).toBeCloseTo(
      scaleGainForVolume(0.085, 0.5),
      6,
    );
    expect(mock.gains[0]?.ramps[1]?.value).toBeGreaterThanOrEqual(0.0001);
  });

  it("resumes a suspended AudioContext cleanly before scheduling notes", async () => {
    const mock = installFakeAudioContext("suspended");
    unlockAudio();
    expect(mock.resume).toHaveBeenCalledTimes(1);

    resetAudioEngineForTests();
    const suspendedMock = installFakeAudioContext("suspended");
    playGenerationBucketCue(660, 0.1);
    expect(suspendedMock.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(suspendedMock.oscillators).toHaveLength(1);
    expect(suspendedMock.oscillators[0]?.frequencies[0]?.value).toBe(660);
  });

  it("plays semantic cues for playtest, generation, optimization (including target-reached triad+octave), and test chime", () => {
    const mock = installFakeAudioContext("running");
    updatePreferences({
      sound: {
        enabled: true,
        volume: 0.8,
        categories: { playtest: true, generation: true, optimization: true },
      },
    });

    playPlaytestEnabledCue();
    playPlaytestWinCue(false);
    playPlaytestWinCue(true);
    playPlaytestFeatureEntryCue();
    playPlaytestFeatureStepCue();
    expect(mock.oscillators.map((o) => o.frequencies[0]?.value)).toEqual([
      523.25, 659.25, 440, 554.37, 523.25, 659.25, 783.99, 523.25, 659.25,
      783.99, 1046.5, 587.33, 880,
    ]);

    mock.oscillators.length = 0;
    playOptimizeBreakthroughCue(99);
    playOptimizeHoldoutVerifiedCue();
    playOptimizeTargetReachedCue();
    expect(mock.oscillators.map((o) => o.frequencies[0]?.value)).toEqual([
      1046.5, // clamped pentatonic top
      523.25,
      783.99, // holdout verified fifth
      523.25,
      659.25,
      783.99,
      1046.5, // target reached C5 -> E5 -> G5 -> C6
    ]);

    // Test chime works even when all categories are disabled, as long as master is enabled and volume > 0.
    mock.oscillators.length = 0;
    updatePreferences({
      sound: {
        enabled: true,
        volume: 0.6,
        categories: { playtest: false, generation: false, optimization: false },
      },
    });
    playTestChime();
    expect(mock.oscillators.length).toBeGreaterThan(0);

    // Empty cue is a no-op.
    mock.oscillators.length = 0;
    playCue("playtest", []);
    expect(mock.oscillators).toHaveLength(0);
  });

  it("sanitizes non-finite offsets/durations and isolates per-note scheduling failures", () => {
    const startedFrequencies: number[] = [];
    const startedTimes: number[] = [];
    const stoppedTimes: number[] = [];
    let callCount = 0;

    class FlakyAudioContext {
      state: AudioContextState = "running";
      currentTime = 5;
      destination = {};
      createOscillator() {
        callCount += 1;
        const shouldFail = callCount === 2;
        return {
          type: "sine" as OscillatorType,
          frequency: {
            setValueAtTime(value: number) {
              if (shouldFail) {
                throw new Error("simulated Web Audio param error");
              }
              startedFrequencies.push(value);
            },
          },
          connect: vi.fn(),
          start(time: number) {
            startedTimes.push(time);
          },
          stop(time: number) {
            stoppedTimes.push(time);
          },
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }

    vi.stubGlobal("AudioContext", FlakyAudioContext);
    updatePreferences({
      sound: { enabled: true, volume: 0.7, categories: { playtest: true } },
    });

    playCue("playtest", [
      {
        frequency: 440,
        offsetSeconds: Number.NaN,
        duration: Number.POSITIVE_INFINITY,
      },
      { frequency: 554.37, offsetSeconds: 0.05, duration: 0.2 }, // throws
      { frequency: 659.25, offsetSeconds: 0.1, duration: Number.NaN }, // still plays
    ]);

    expect(startedFrequencies).toEqual([440, 659.25]);
    expect(startedTimes).toEqual([5, 5.1]);
    expect(stoppedTimes[0]).toBeCloseTo(5.56, 6);
    expect(stoppedTimes[1]).toBeCloseTo(5.66, 6);
  });
});
