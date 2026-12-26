import { Button } from "@slotbench/ui/button";
import { useEffect, useRef, useState } from "react";
import { multiplier } from "../../model/live-mix-display";
import { RoundPlayer } from "../../round-player/player";
import { readPlayback, type RoundPlayback } from "../../round-player/source";
import {
  generationMessage,
  generationRecord,
  GenerationRequestError,
  invalidGeneration,
  requestGeneration,
  requireGenerationOwner,
} from "../../runs/client";
import type { GenerationReport, KeptSeed } from "../../runs/report";
import { useGenerationSelection } from "../../runs/selection";

function seedNumber(ordinal: number) {
  return "#" + String(ordinal).padStart(5, "0");
}

async function replaySeed(
  owner: string,
  id: string,
  snapshot: string,
  seed: KeptSeed,
  signal: AbortSignal,
) {
  await requireGenerationOwner(owner, signal);
  const response = await requestGeneration(
    `/api/generation/jobs/${id}/trace/${seed.ordinal}`,
    signal,
  );
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 8 * 1024 * 1024) invalidGeneration();
  const round: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const playback = readPlayback({
    kind: "selected",
    protocol: "seeded-v1",
    round,
  });
  const { snapshotId, seed: rawSeed } = generationRecord(round);
  if (
    snapshotId !== snapshot ||
    playback.events.at(-1)?.runningTotal !== seed.payout ||
    !Array.isArray(rawSeed) ||
    rawSeed
      .slice(0, 4)
      .map((n: unknown) => Number(n).toString(16).padStart(2, "0"))
      .join("") !== seed.seedTag
  )
    invalidGeneration();
  await requireGenerationOwner(owner, signal);
  return playback;
}

export function KeptSeeds({
  group,
  runId,
  snapshot,
}: {
  group: GenerationReport["groups"][number];
  runId: string;
  snapshot: string;
}) {
  const owner = useGenerationSelection()?.owner;
  const seeds = group.buckets
    .flatMap((bucket) => bucket.latestKept ?? [])
    .sort((a, b) => b.ordinal - a.ordinal)
    .slice(0, 8);
  const [selected, setSelected] = useState<number>();
  const [result, setResult] = useState<{
    seed: KeptSeed;
    playback?: RoundPlayback;
    error?: string;
  }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const active =
    result?.seed ?? seeds.find((seed) => seed.ordinal === selected) ?? seeds[0];

  function choose(ordinal: number) {
    request.current?.abort();
    setResult(undefined);
    setSelected(ordinal);
  }

  async function replay(seed: KeptSeed) {
    if (!owner) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSelected(seed.ordinal);
    setResult({ seed });
    try {
      const playback = await replaySeed(
        owner,
        runId,
        snapshot,
        seed,
        controller.signal,
      );
      if (!controller.signal.aborted) setResult({ seed, playback });
    } catch (error) {
      if (!controller.signal.aborted)
        setResult({
          seed,
          error:
            error instanceof GenerationRequestError && error.status === 429
              ? "Replay queue full. Try again shortly."
              : generationMessage(error),
        });
    }
  }

  const pending = Boolean(result && !result.playback && !result.error);
  return (
    <div className="generation-kept">
      <h4 className="ui-eyebrow">Latest kept seeds</h4>
      <div role="group" aria-label="Latest kept seeds">
        {seeds.map(({ ordinal, payout, split }) => (
          <button
            type="button"
            key={ordinal}
            aria-pressed={ordinal === active?.ordinal}
            onClick={() => choose(ordinal)}
          >
            <span className="ui-mono">{seedNumber(ordinal)}</span>
            {split && (
              <span className="ui-label">
                Base {multiplier(split.base)}
                {split.feature > 0n &&
                  " · Feature +" + multiplier(split.feature)}
              </span>
            )}
            <b>{multiplier(payout)}</b>
          </button>
        ))}
      </div>
      {!active ? (
        <p className="ui-label">No kept seeds yet.</p>
      ) : (
        <Button
          variant="secondary"
          type="button"
          disabled={pending || !owner}
          onClick={() => void replay(active)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M7 4v16l13-8z" />
          </svg>
          Replay seed {seedNumber(active.ordinal)}
        </Button>
      )}
      {result && (
        <div className="generation-replay">
          {pending && (
            <p role="status">
              Waiting for seed {seedNumber(result.seed.ordinal)}…
            </p>
          )}
          {result.error && <p role="alert">{result.error}</p>}
          {result.playback && (
            <>
              <h4>Seed {seedNumber(result.seed.ordinal)}</h4>
              <RoundPlayer playback={result.playback} />
            </>
          )}
          <Button
            type="button"
            onClick={() => {
              request.current?.abort();
              setResult(undefined);
            }}
          >
            {pending ? "Cancel replay" : "Close replay"}
          </Button>
        </div>
      )}
    </div>
  );
}
