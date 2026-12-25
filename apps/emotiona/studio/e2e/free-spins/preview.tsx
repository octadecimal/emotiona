import { useState } from "react";
import { createRoot } from "react-dom/client";
import draft from "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json";
import { RoundPlayer } from "../../src/round-player/player";
import { readPlayback } from "../../src/round-player/source";
import type { RoundPlayback } from "../../src/round-player/source";
import { maximumReturnLabels } from "../../src/round-contract/maximum-return";
import type {
  MaximumReturnKind,
  MaximumReturnPolicy,
} from "../../src/round-contract/maximum-return";
import "../../src/styles.css";

const seed = Array.from({ length: 32 }, (_, index) => (index === 31 ? 3 : 0));
const presets = [
  { label: "Replay seed 3", stepLimit: 4096, cap: null },
  { label: "Replay with 1.5× cap", stepLimit: 4096, cap: "1500000" },
  { label: "Replay with 30 steps", stepLimit: 30, cap: null },
] as const;
const policies = [
  "hard-stop",
  "capped-continuation",
  "natural-limit",
  "pool-exclusion",
] as const;

function maximumReturnDraft(kind: MaximumReturnKind | "hard-stop") {
  const example = structuredClone(draft);
  example.freeSpins.retriggerThreshold = 15;
  example.freeSpins.multiplierIncrement = 0;
  const [entry, spin] = example.winRules.rules;
  if (!entry?.awards[0] || !spin?.awards[0]) throw new Error("Missing awards.");
  entry.awards[0].amount = "4800000000";
  spin.awards[0].amount = "700000000";
  return kind === "hard-stop"
    ? example
    : { ...example, maximumReturnPolicy: { version: 1 as const, kind } };
}

function FreeSpinsReplay() {
  const [playback, setPlayback] = useState<RoundPlayback>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function replay(
    { stepLimit, cap }: { stepLimit: number; cap: string | null },
    source: typeof draft & {
      maximumReturnPolicy?: MaximumReturnPolicy;
    } = draft,
  ) {
    setPending(true);
    setError("");
    setPlayback(undefined);
    try {
      const response = await fetch("/api/studio/seeded-round", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draft: source,
          seed,
          rules: { stepLimit, cap },
        }),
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
          expectedExecution: {
            stepLimit,
            cap: cap === null ? null : BigInt(cap),
            policy: source.maximumReturnPolicy,
          },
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
      <details>
        <summary>Maximum return example</summary>
        <p>4,800× base award, then two 700× spins with a 5,000× threshold.</p>
        <div className="flex flex-wrap gap-2">
          {policies.map((kind) => (
            <button
              key={kind}
              className="rounded border px-2 py-1"
              disabled={pending}
              onClick={() =>
                void replay(
                  { stepLimit: 4096, cap: "5000000000" },
                  maximumReturnDraft(kind),
                )
              }
            >
              {maximumReturnLabels[kind]}
            </button>
          ))}
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      {playback && <RoundPlayer playback={playback} />}
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<FreeSpinsReplay />);
