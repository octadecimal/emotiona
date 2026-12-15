import { useId, useMemo, useState } from "react";
import { count } from "../overview/format";
import type { SymbolClient } from "./client";
import type { VerifiedSymbolReplay } from "./files";
import { symbolPlayback } from "./live-run";
import { SymbolSeedInspection, symbolSeedDisposition } from "./symbol-buckets";

export function SymbolReplayInspection({
  replayed,
  client,
}: {
  replayed: VerifiedSymbolReplay;
  client: SymbolClient;
}) {
  const { submitted, edit, swaps } = replayed;
  const id = useId();
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<number>();
  const playback = useMemo(() => symbolPlayback(submitted), [submitted]);
  const bucket =
    selection === undefined
      ? undefined
      : submitted.drawKeyIndices[selection - submitted.spec.seed];
  const slot =
    selection === undefined ? -1 : edit.shuffledSeeds.indexOf(selection);

  return (
    <div className="replay-seed">
      <form
        className="name-field"
        onSubmit={(event) => {
          event.preventDefault();
          setSelection(/^\d+$/u.test(query.trim()) ? Number(query) : -1);
        }}
      >
        <label htmlFor={id}>Inspect seed</label>
        <input
          id={id}
          inputMode="numeric"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <button type="submit" className="button button-secondary">
          Find seed
        </button>
        <output aria-live="polite" htmlFor={id}>
          {selection === undefined
            ? "Enter a seed ID to see its grid and payout."
            : bucket === undefined
              ? "This seed is outside the run."
              : `Draw ${count(selection - submitted.spec.seed + 1)} · ${slot === -1 ? "Discarded" : `Retained at sampling position ${count(slot + 1)}`}`}
        </output>
      </form>
      {selection !== undefined && bucket !== undefined && (
        <SymbolSeedInspection
          key={selection}
          seed={selection}
          submitted={submitted}
          client={client}
          disposition={symbolSeedDisposition(
            selection,
            slot !== -1,
            swaps,
            playback,
            bucket,
          )}
          payout={playback.exactPayouts.labels[bucket]!}
        />
      )}
    </div>
  );
}
