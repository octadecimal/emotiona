import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetAudioEngineForTests,
  scaleGainForVolume,
} from "../preferences/sound-engine";
import { resetPreferences, updatePreferences } from "../preferences/store";
import {
  activateSuccessChime,
  playBucketChime,
  playSuccessChime,
} from "./success-chime";

interface ToneMocks {
  readonly setValueAtTime: ReturnType<typeof vi.fn>;
  readonly exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  readonly start: ReturnType<typeof vi.fn>;
  readonly stop: ReturnType<typeof vi.fn>;
  readonly connect: ReturnType<typeof vi.fn>;
  readonly resume: ReturnType<typeof vi.fn>;
  readonly createOscillator: ReturnType<typeof vi.fn>;
}

function installFakeAudioContext(
  initialState: AudioContextState = "running",
): ToneMocks {
  const setValueAtTime = vi.fn();
  const exponentialRampToValueAtTime = vi.fn();
  const start = vi.fn();
  const stop = vi.fn();
  const connect = vi.fn();
  const resume = vi.fn(function (this: { state: AudioContextState }) {
    this.state = "running";
    return Promise.resolve();
  });
  const createOscillator = vi.fn(() => ({
    type: "sine",
    frequency: { setValueAtTime },
    connect,
    start,
    stop,
  }));

  class FakeAudioContext {
    state: AudioContextState = initialState;
    currentTime = 10;
    destination = {};
    createOscillator = createOscillator;
    createGain() {
      return {
        gain: { setValueAtTime, exponentialRampToValueAtTime },
        connect,
      };
    }
    resume = resume;
  }

  vi.stubGlobal("AudioContext", FakeAudioContext);
  return {
    setValueAtTime,
    exponentialRampToValueAtTime,
    start,
    stop,
    connect,
    resume,
    createOscillator,
  };
}

describe("success-chime delegation to unified sound engine", () => {
  beforeEach(() => {
    localStorage.clear();
    resetPreferences();
    resetAudioEngineForTests();
  });

  afterEach(() => {
    resetAudioEngineForTests();
    resetPreferences();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("schedules optional offsetSeconds and scales gain by master volume", () => {
    const mocks = installFakeAudioContext();
    updatePreferences({ sound: { enabled: true, volume: 0.5 } });

    playBucketChime(523);
    expect(mocks.start).toHaveBeenCalledWith(10);
    expect(mocks.stop).toHaveBeenCalledWith(10.56);
    expect(mocks.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      scaleGainForVolume(0.085, 0.5),
      10.012,
    );

    playBucketChime(659, 0.25);
    expect(mocks.start).toHaveBeenCalledWith(10.25);
    expect(mocks.stop).toHaveBeenCalledWith(10.81);
  });

  it("gates playBucketChime and playSuccessChime on master mute, zero volume, and generation category", () => {
    const mocks = installFakeAudioContext();

    // Master mute short-circuits with zero oscillators.
    updatePreferences({ sound: { enabled: false } });
    playBucketChime(523);
    playSuccessChime();
    expect(mocks.createOscillator).not.toHaveBeenCalled();

    // Master volume 0 short-circuits with zero oscillators.
    updatePreferences({ sound: { enabled: true, volume: 0 } });
    playBucketChime(523);
    playSuccessChime();
    expect(mocks.createOscillator).not.toHaveBeenCalled();

    // Generation category off short-circuits even while master is enabled.
    updatePreferences({
      sound: { enabled: true, volume: 0.8, categories: { generation: false } },
    });
    playBucketChime(523);
    playSuccessChime();
    expect(mocks.createOscillator).not.toHaveBeenCalled();

    // Re-enabling generation plays the two-note success chime (660 -> 880 Hz).
    updatePreferences({
      sound: { categories: { generation: true } },
    });
    playSuccessChime();
    expect(mocks.createOscillator).toHaveBeenCalledTimes(2);
    expect(mocks.setValueAtTime).toHaveBeenCalledWith(660, 10);
    expect(mocks.setValueAtTime).toHaveBeenCalledWith(880, 10.095);
  });

  it("delegates activateSuccessChime to unlockAudio on suspended contexts", () => {
    const mocks = installFakeAudioContext("suspended");
    activateSuccessChime();
    expect(mocks.resume).toHaveBeenCalledTimes(1);
  });
});
