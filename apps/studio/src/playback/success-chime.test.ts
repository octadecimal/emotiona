import { afterEach, describe, expect, it, vi } from "vitest";

describe("playBucketChime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("schedules optional offsetSeconds while remaining backward-compatible", async () => {
    const setValueAtTime = vi.fn();
    const exponentialRampToValueAtTime = vi.fn();
    const start = vi.fn();
    const stop = vi.fn();
    const connect = vi.fn();

    class FakeAudioContext {
      state: AudioContextState = "running";
      currentTime = 10;
      destination = {};
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime },
          connect,
          start,
          stop,
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime, exponentialRampToValueAtTime },
          connect,
        };
      }
      resume() {
        this.state = "running";
        return Promise.resolve();
      }
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);
    const { playBucketChime } = await import("./success-chime");

    playBucketChime(523);
    expect(start).toHaveBeenCalledWith(10);
    expect(stop).toHaveBeenCalledWith(10.56);

    playBucketChime(659, 0.25);
    expect(start).toHaveBeenCalledWith(10.25);
    expect(stop).toHaveBeenCalledWith(10.81);
  });
});
