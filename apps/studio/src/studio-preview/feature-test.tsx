import { useEffect, useRef, useState } from "react";
import { RoundPlayer } from "../round-player/player";
import { readPlayback } from "../round-player/source";
import type { RoundPlayback } from "../round-player/source";
import { resolveLines } from "../round-contract/resolution";
import { verifyGridEffects } from "../round-contract/grid-effects";
import { readSeededEvents } from "../round-contract/seeded";
import { ensure, object } from "../round-contract/wire";
import { sendStudioRequest } from "../service-transport";
import { linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";

export function FeatureTest({ value }: { value: LinesDraft }) {
  const [pending, setPending] = useState(false);
  const [playback, setPlayback] = useState<RoundPlayback>();
  const [error, setError] = useState("");
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);
  const config = value.freeSpins;
  const gridEffects = value.gridEffects;
  const name = value.symbols.find(({ id }) => id === config?.symbolId)?.name;

  async function run(
    seedNumber: number,
    forced: boolean,
    symbol: FormDataEntryValue | null,
  ) {
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setPlayback(undefined);
    try {
      const bytes = new Uint8Array(32);
      new DataView(bytes.buffer).setUint32(28, seedNumber);
      const draft = linesAuthoringJson(value);
      const forcedSymbol =
        forced && gridEffects && typeof symbol === "string"
          ? `,"forcedSymbol":${JSON.stringify(symbol)}`
          : "";
      const body = `{"draft":${draft},"seed":${JSON.stringify(Array.from(bytes))},"rules":{"stepLimit":4096,"cap":"${value.targets.cap.toString()}"}${forcedSymbol}}`;
      const response = await sendStudioRequest(
        forced ? "/api/studio/feature-test" : "/api/studio/seeded-round",
        body,
        controller.signal,
      );
      const data: unknown = await response.json();
      if (!response.ok) {
        const problem =
          typeof data === "object" && data !== null && "error" in data
            ? data.error
            : null;
        throw new Error(
          problem &&
            typeof problem === "object" &&
            "message" in problem &&
            typeof problem.message === "string"
            ? problem.message
            : "The round could not be completed.",
        );
      }
      if (forced) {
        const wire = object(data, "kind events");
        ensure(
          wire.kind ===
            (gridEffects ? "forced-grid-effects" : "forced-final-spin"),
          "Invalid forced test response.",
        );
        const forcedGridSequences: number[] = [];
        if (gridEffects) {
          const ledger = readSeededEvents(wire.events);
          verifyGridEffects(ledger, true);
          for (const { sequence, payload } of ledger.events)
            if (
              payload.kind === "grid-transformed" &&
              payload.operation === "forced-grid"
            )
              forcedGridSequences.push(sequence);
        }
        setPlayback(
          readPlayback({
            kind: "scenario",
            events: wire.events,
            forcedGridSequences,
          }),
        );
      } else {
        const { mathHash } = await resolveLines(draft);
        ensure(
          typeof data === "object" &&
            data !== null &&
            "snapshotId" in data &&
            data.snapshotId === mathHash,
          "The replay does not match the current math hash.",
        );
        setPlayback(
          readPlayback({ kind: "natural", protocol: "seeded-v1", round: data }),
        );
      }
    } catch (problem) {
      if (!controller.signal.aborted)
        setError(
          problem instanceof Error
            ? problem.message
            : "The round could not be completed.",
        );
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div className="studio-feature-test">
      {config && (
        <p>
          Entry needs {config?.entryThreshold} {name} symbols and a retrigger
          needs {config?.retriggerThreshold}.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(
            event.currentTarget,
            event.nativeEvent.submitter,
          );
          void run(
            Number(fields.get("seed")),
            fields.get("scenario") === "forced",
            fields.get("symbol"),
          );
        }}
      >
        <label>
          Seed{" "}
          <input
            name="seed"
            type="number"
            min={0}
            max={0xffff_ffff}
            step={1}
            defaultValue={3}
            required
          />
        </label>
        {gridEffects && (
          <label>
            Forced grid symbol
            <select name="symbol">
              {value.symbols
                .filter(({ enabled }) => enabled)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <div className="studio-preview-actions">
          <button disabled={pending}>Run seeded round</button>
          <button name="scenario" value="forced" disabled={pending}>
            {gridEffects ? "Run forced grid" : "Force final-spin retrigger"}
          </button>
        </div>
      </form>
      <p className="studio-feature-notice">
        {gridEffects
          ? "A forced grid fills the starting layout with the chosen symbol. Forced tests stay outside generation and the reusable library."
          : "Forced tests enter Free Spins and add one retrigger on the last starting spin, with other retriggers suppressed. They cannot be used for generation."}
      </p>
      {pending && <p role="status">Running round…</p>}
      {error && <p role="alert">{error}</p>}
      {playback && <RoundPlayer playback={playback} />}
    </div>
  );
}
