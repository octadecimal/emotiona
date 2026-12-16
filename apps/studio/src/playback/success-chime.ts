let context: AudioContext | undefined;

function audioContext(): AudioContext | undefined {
  if (context) return context;
  try {
    if (
      typeof window === "undefined" ||
      typeof window.AudioContext !== "function"
    )
      return undefined;
    context = new window.AudioContext();
    return context;
  } catch {
    return undefined;
  }
}

export function activateSuccessChime() {
  const audio = audioContext();
  if (!audio || audio.state !== "suspended") return;
  try {
    void audio.resume().catch(() => undefined);
  } catch {
    // Audio is optional; browsers and devices may reject playback.
  }
}

export function playSuccessChime() {
  const audio = context;
  if (audio?.state === "running") playTone(audio);
}

export function playBucketChime(frequency: number) {
  const audio = context;
  if (audio?.state !== "running") return;
  try {
    const start = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.56);
  } catch {
    // Audio is optional; ignore unavailable or interrupted output devices.
  }
}

function playTone(audio: AudioContext) {
  try {
    const start = audio.currentTime;
    for (const [offset, frequency] of [
      [0, 660],
      [0.095, 880],
    ] as const) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start + offset);
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.025, start + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.14);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.15);
    }
  } catch {
    // Audio is optional; ignore unavailable or interrupted output devices.
  }
}
