import { useState } from "react";
import { createRoot } from "react-dom/client";
import draft from "../../../../crates/emotiona-contract/tests/fixtures/free-spins-v5.json";
import { RoundPlayer } from "../../src/round-player/player";
import { readPlayback } from "../../src/round-player/source";
import type { RoundPlayback } from "../../src/round-player/source";
import "../../src/styles.css";

const seed = Array.from({ length: 32 }, (_, index) => (index === 31 ? 3 : 0));
const presets = [
  { label: "Replay seed 3", stepLimit: 4096, cap: null },
  { label: "Replay with 1.5× cap", stepLimit: 4096, cap: "1500000" },
  { label: "Replay with 30 steps", stepLimit: 30, cap: null },
] as const;

function FreeSpinsReplay() {
  const [playback, setPlayback] = useState<RoundPlayback>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function replay({ stepLimit, cap }: (typeof presets)[number]) {
    setPending(true);
    setError("");
    setPlayback(undefined);
    try {
      const response = await fetch("/api/studio/seeded-round", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft, seed, rules: { stepLimit, cap } }),
      });
      if (response.status === 401)
        throw new Error("Sign in to replay a round.");
      if (response.status === 422 && stepLimit === 30)
        throw new Error("Round interrupted at the step limit.");
      if (!response.ok) throw new Error("Could not complete this round.");
      setPlayback(
        readPlayback({
          kind: "selected",
          protocol: "seeded-v1",
          round: await response.json(),
        }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Replay failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-4 p-4">
      <h1>Free Spins replay</h1>
      <div className="flex flex-wrap gap-2">
        <a href="/sign-in">Sign in</a>
        {presets.map((preset) => (
          <button
            key={preset.label}
            className="rounded border px-2 py-1"
            disabled={pending}
            onClick={() => void replay(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {playback && <RoundPlayer playback={playback} />}
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<FreeSpinsReplay />);
