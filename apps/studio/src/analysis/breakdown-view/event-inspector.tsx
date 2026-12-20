import { readRecordedRound } from "../breakdown";
import type { RecordedEvent } from "../breakdown";
import type { SampleSelection } from "../sampling";
import type { Analysis } from "../evidence";
import { isActive } from "../../round-contract/topology";
import type { Layout } from "../../round-contract/topology";
import { useState, useEffect } from "react";
import type { Result } from "./grouping";
import { generationMessage } from "../../runs/client";
import { multiplier } from "../../model/live-mix-display";

type Ledger = Awaited<ReturnType<typeof readRecordedRound>>;

export function EventInspector({
  selection: { owner, run },
  analysis,
  reference,
  layout,
  onClose,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  reference: RecordedEvent;
  layout?: Layout;
  onClose: () => void;
}) {
  const [state, setState] = useState<Result<Ledger>>();
  const { ordinal, sequence } = reference;
  const [index, setIndex] = useState(sequence);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readRecordedRound(
      { owner, run },
      analysis,
      { ordinal, sequence },
      signal,
    ).then(
      (data) => {
        if (!signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [owner, run, analysis, ordinal, sequence]);
  if (!state) return <p role="status">Loading recorded round…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { data } = state;
  const event = data[index];
  if (!event) return null;
  const { payload } = event;
  let grid: (string | null)[][] | undefined;
  let lockedValues = new Map<string, bigint>();
  for (const frame of data.slice(0, index + 1)) {
    switch (frame.payload.kind) {
      case "feature-entered":
      case "feature-exited":
        grid = undefined;
        lockedValues = new Map();
        break;
      case "spin-started":
        grid = undefined;
        break;
      case "grid-revealed":
      case "cells-revealed":
        grid = frame.payload.columns;
        if (
          "lockedValues" in frame.payload &&
          frame.payload.lockedValues !== undefined
        ) {
          lockedValues = new Map(
            frame.payload.lockedValues.map(([pos, amt]) => [String(pos), amt]),
          );
        }
        break;
      case "grid-transformed":
        grid = frame.payload.after;
        if (frame.payload.lockedValues !== undefined) {
          lockedValues = new Map(
            frame.payload.lockedValues.map(([pos, amt]) => [String(pos), amt]),
          );
        }
        break;
    }
  }
  const name =
    payload.kind.charAt(0).toUpperCase() +
    payload.kind.slice(1).replaceAll("-", " ");
  return (
    <div className="analysis-event-inspector">
      <div className="analysis-kv-row">
        <h3>Recorded event</h3>
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          onClick={onClose}
        >
          Clear
        </button>
      </div>
      <p>
        Seed {ordinal} · event {index + 1} of {data.length}
      </p>
      <h4 className="analysis-event-name">{name}</h4>
      <p>{event.modePath.join(" / ")}</p>
      {grid &&
        (() => {
          const colCount = grid.length;
          const rowCount =
            grid.reduce((max, column) => Math.max(max, column.length), 0) || 3;
          const dense = colCount >= 6 || rowCount >= 5;
          const applicableLayout =
            layout !== undefined &&
            layout.heights.length === colCount &&
            layout.heights.every((height) => height >= 1 && height <= rowCount)
              ? layout
              : undefined;
          return (
            <div className="analysis-event-grid-wrap">
              <table
                className="analysis-event-grid"
                data-dense={dense ? "true" : undefined}
              >
                <caption>Recorded grid</caption>
                <tbody>
                  {Array.from({ length: rowCount }, (_, row) => (
                    <tr key={row}>
                      {grid.map((column, col) => {
                        const raw = column[row] ?? null;
                        const locked = lockedValues.get(`${col},${row}`);
                        const inactive =
                          raw === null &&
                          locked === undefined &&
                          applicableLayout !== undefined &&
                          !isActive(applicableLayout, [col, row]);
                        if (inactive) {
                          return (
                            <td
                              key={col}
                              className="is-inactive"
                              data-inactive="true"
                              aria-label="Inactive cell"
                            />
                          );
                        }
                        return (
                          <td
                            key={col}
                            data-empty={raw === null ? "true" : undefined}
                          >
                            {raw ?? "—"}
                            {locked !== undefined
                              ? ` (${multiplier(locked)})`
                              : ""}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      {payload.kind === "award-applied" && (
        <p>
          {"id" in payload && /^feat-\d+-full-grid$/u.test(payload.id)
            ? "Full-grid bonus · "
            : "id" in payload && /^feat-\d+-lock-\d+-\d+$/u.test(payload.id)
              ? "Deferred locked coin · "
              : ""}
          Requested {multiplier(payload.requested)} · Credited{" "}
          {multiplier(event.delta)}
        </p>
      )}
      {payload.kind === "variable-set" && (
        <p>
          {payload.id} · {String(payload.previous?.value ?? "—")} →{" "}
          {String(payload.value.value)}
        </p>
      )}
      {payload.kind === "grid-transformed" && (
        <p>
          {payload.action} · {payload.operation}
          {payload.lockedValues &&
            payload.lockedValues.length > 0 &&
            ` · ${payload.lockedValues.length} locked coins (${multiplier(
              payload.lockedValues.reduce((acc, [, amt]) => acc + amt, 0n),
            )})`}
          {payload.heldCells &&
            (!payload.lockedValues || payload.lockedValues.length === 0) &&
            payload.heldCells.some((c) => c.scope === "feature") &&
            ` · ${payload.heldCells.filter((c) => c.scope === "feature").length} sticky`}
          {payload.collected > 0n && ` · +${multiplier(payload.collected)}`}
        </p>
      )}
      {payload.kind === "win-rules-evaluated" &&
        payload.candidates.some(
          (c) =>
            c.disposition === "accepted" && "ways" in c && c.ways && c.ways > 1,
        ) && (
          <p>
            {payload.candidates
              .filter((c) => c.disposition === "accepted")
              .map((c) =>
                "ways" in c && c.ways && c.ways > 1
                  ? `${c.symbolId} (${c.ways} ways)`
                  : c.symbolId,
              )
              .join(", ")}
          </p>
        )}
      <p>Running total {multiplier(event.runningTotal)}</p>
      <div className="analysis-event-actions">
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          Previous event
        </button>
        <button
          type="button"
          className="studio-preview-outline analysis-small-btn"
          disabled={index === data.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next event
        </button>
      </div>
    </div>
  );
}
