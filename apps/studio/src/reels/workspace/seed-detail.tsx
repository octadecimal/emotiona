import { useEffect, useMemo, useRef, useState } from "react";
import { useReelRequest } from "../draft/use-reel-request";
import type { HistoryRun } from "./comparison";
import { seedKey } from "./run";
import type { ReelWorkspaceClient } from "./service";
import { Table } from "./views";

type ReelEntry = Extract<HistoryRun, { apiVersion: 3 }>;

export function SeedDetail({
  entry,
  seed,
  client,
  busy,
  onClose,
  onSwap,
}: {
  entry: ReelEntry;
  seed: number;
  client: ReelWorkspaceClient;
  busy: boolean;
  onClose?: () => void;
  onSwap:
    | ((entry: ReelEntry, retained: number, replacement: number) => void)
    | undefined;
}) {
  const { submitted, edit } = entry;
  const { model } = submitted.spec;
  const heading = useRef<HTMLHeadingElement>(null);
  const interactive = onClose !== undefined;
  useEffect(() => {
    if (interactive) heading.current?.focus();
  }, [interactive]);
  const result = useReelRequest(String(seed), (signal) =>
    client.detail(submitted, seed, signal),
  );
  const members = useMemo(
    () => new Set(edit?.shuffledSeeds ?? submitted.shuffledSeedIds),
    [edit, submitted],
  );
  const key = seedKey(submitted, seed);
  const firstReplacement = useMemo(() => {
    if (!onSwap || !members.has(seed)) return undefined;
    const draw = submitted.drawKeyIndices.findIndex((_, index) => {
      const candidate = submitted.spec.seed + index;
      return !members.has(candidate) && seedKey(submitted, candidate) === key;
    });
    return draw < 0 ? undefined : submitted.spec.seed + draw;
  }, [key, members, onSwap, seed, submitted]);
  const [replacement, setReplacement] = useState<string>();
  const target =
    replacement === undefined
      ? firstReplacement
      : replacement === ""
        ? undefined
        : Number(replacement);
  const validSwap =
    target !== undefined &&
    Number.isInteger(target) &&
    !members.has(target) &&
    seedKey(submitted, target) === key;
  const detail = result.status === "ready" ? result.value : undefined;
  const names = new Map(model.symbols.map(({ id, name }) => [id, name]));
  return (
    <section className="reel-workspace-card" aria-label="Seed detail">
      <div className="reel-workspace-actions">
        <h2 ref={heading} tabIndex={-1}>
          Seed {seed} detail
        </h2>
        {onClose && (
          <button type="button" onClick={onClose}>
            Close detail
          </button>
        )}
      </div>
      {result.status === "pending" && (
        <p role="status">Loading submitted reel stops…</p>
      )}
      {result.status === "error" && <p role="alert">{result.message}</p>}
      {detail && (
        <>
          <p>
            Exact return <strong>{detail.key}×</strong> across {detail.stakes}{" "}
            {detail.stakes === 1 ? "stake" : "stakes"}.
          </p>
          <Table
            label="Wrapped grid"
            headers={Array.from(
              { length: model.columns },
              (_, index) => "Reel " + (index + 1),
            )}
          >
            {Array.from({ length: model.rows }, (_, row) => (
              <tr key={row}>
                {Array.from({ length: model.columns }, (_, column) => {
                  const id = detail.cells[row * model.columns + column]!;
                  const winning = detail.awards.some(({ cells }) =>
                    cells.some(([r, c]) => r === row && c === column),
                  );
                  return (
                    <td key={column} data-winning={winning || undefined}>
                      {names.get(id)}
                      {winning && <span className="sr-only"> (winning)</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </Table>
          <div className="reel-detail-strips">
            {model.strips.map((strip, reel) => {
              const stop = detail.stops[reel]!;
              const window = Array.from(
                { length: model.rows },
                (_, row) => (stop + row) % strip.length,
              );
              return (
                <section key={reel} aria-label={"Submitted reel " + (reel + 1)}>
                  <h3>
                    Reel {reel + 1} · Stop {stop}
                  </h3>
                  <p>Window {window.join(" → ")}</p>
                  <ol start={0}>
                    {strip.map((index, position) => (
                      <li
                        key={position}
                        data-window={window.includes(position) || undefined}
                        aria-current={stop === position ? "true" : undefined}
                      >
                        <span>{position}</span> {model.symbols[index]?.name}
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
          </div>
          <h3>Awards</h3>
          {detail.awards.length ? (
            <ul>
              {detail.awards.map((award, index) => (
                <li key={index}>
                  {award.path === undefined
                    ? "Any Pays"
                    : "Path " + award.path + " from the " + award.edge}{" "}
                  · {award.count} {names.get(award.symbolId)} · Tier{" "}
                  {award.tierCount} · Award {award.award}/100
                </li>
              ))}
            </ul>
          ) : (
            <p>No winning rules.</p>
          )}
          {onSwap && members.has(seed) && (
            <div className="reel-workspace-actions">
              {firstReplacement === undefined ? (
                <p>No discarded seed with the same exact return.</p>
              ) : (
                <>
                  <label>
                    Equal-return replacement seed
                    <input
                      type="number"
                      min={submitted.spec.seed}
                      max={submitted.spec.seed + submitted.spec.budget - 1}
                      value={replacement ?? firstReplacement}
                      onChange={(event) =>
                        setReplacement(event.currentTarget.value)
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={
                      !validSwap || busy || (entry.swaps?.length ?? 0) >= 1000
                    }
                    onClick={() => {
                      if (validSwap) onSwap(entry, seed, target);
                    }}
                  >
                    Swap seed
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
