import { useEffect, useState } from "react";
import { dispositionLabel } from "../round-contract/win-rules";
import { activeCells, isActive } from "../round-contract/topology";
import { WinRulesEditor } from "./win-rules-editor";
import { formatAmount } from "../round-player/frame";
import { signal, useStudioValue } from "./draft";
import { activeLines, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { evaluateScenario } from "./lines-scenario-client";
import type { ScenarioResult } from "./lines-scenario-client";
import { PathBoard, PathOverlay } from "./path-board";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";

type Draft = EditorProps<LinesDraft>["draft"];
const sample = [
  ["diamond", "cherry", "bell"],
  ["diamond", "diamond", "bell"],
  ["diamond", "cherry", "diamond"],
  ["star", "diamond", "star"],
  ["diamond", "star", "lemon"],
];

function createScenarioView() {
  return {
    columns: signal(sample),
    brush: signal("diamond"),
    trace: signal<string | undefined>(undefined),
  };
}

const views = new WeakMap<Draft, ReturnType<typeof createScenarioView>>();

function scenarioView(draft: Draft) {
  const existing = views.get(draft);
  if (existing) return existing;
  const view = createScenarioView();
  views.set(draft, view);
  return view;
}

export function ScenarioInspector({ draft }: { draft: Draft }) {
  const { value } = useStudioValue(draft.revision);
  return (
    <div className="studio-path-inspector">
      <h3>Win Rules</h3>
      {value.winRules ? (
        <p>
          {value.winRules.rules.length} rules ·{" "}
          {value.winRules.layout
            ? activeCells(value.winRules.layout).length + " active cells"
            : activeLines(value.lines).length + " enabled paths"}
        </p>
      ) : (
        <>
          <p>{activeLines(value.lines).length} enabled paths · Left to right</p>
          <p>
            Each line pays its highest qualifying award. Equal awards favor the
            longer match. The round adds each line’s award in total-wager
            multiples.
          </p>
        </>
      )}
    </div>
  );
}

type Evaluation = { body: string } & (
  { result: ScenarioResult } | { error: string }
);

export function LinesScenario({
  draft,
  editLines,
  openPaytable,
}: {
  draft: Draft;
  editLines: () => void;
  openPaytable: () => void;
}) {
  const { value } = useStudioValue(draft.revision);
  const views = scenarioView(draft);
  const painted = useStudioValue(views.columns);
  const selectedBrush = useStudioValue(views.brush);
  const selectedTrace = useStudioValue(views.trace);
  const [attempt, setAttempt] = useState(0);
  const [evaluation, setEvaluation] = useState<Evaluation>();
  const palette = value.symbols.filter(({ enabled }) => enabled);
  const fallback = palette[0]?.id ?? "";
  const symbols = new Map(palette.map((symbol) => [symbol.id, symbol]));
  const brush = symbols.has(selectedBrush) ? selectedBrush : fallback;
  const layout = value.winRules?.layout;
  const columns = painted.map((column) =>
    column.map((id) => (symbols.has(id) ? id : fallback)),
  );
  const activeColumns = layout
    ? columns.map((column, reel) =>
        column.map((id, row) => (isActive(layout, [reel, row]) ? id : null)),
      )
    : columns;
  const body = `{"draft":${linesAuthoringJson(value)},"columns":${JSON.stringify(activeColumns)}}`;

  useEffect(() => {
    const controller = new AbortController();
    void evaluateScenario(body, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setEvaluation({ body, result });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setEvaluation({
            body,
            error:
              error instanceof Error
                ? error.message
                : "Try evaluating the grid again.",
          });
      },
    );
    return () => controller.abort();
  }, [body, attempt]);

  const current = evaluation?.body === body ? evaluation : undefined;
  const result = current && "result" in current ? current.result : undefined;
  const trace = result?.trace ?? [];
  const candidates = result?.candidates;
  const ruleWinners =
    candidates?.filter(({ disposition }) => disposition === "accepted") ?? [];
  const selectedRule = candidates?.find(({ id }) => id === selectedTrace);
  const winners = trace.flatMap((line) => {
    const match = line.matches.find(
      ({ disposition }) => disposition === "accepted",
    );
    return match ? [{ lineId: line.lineId, match }] : [];
  });
  const selected = winners.find(({ lineId }) => lineId === selectedTrace);
  const overlay = selected
    ? [selected.match.positions]
    : winners.map(({ match }) => match.positions);
  const highlighted = selectedRule
    ? [selectedRule.positions]
    : [...overlay, ...ruleWinners.map(({ positions }) => positions)];
  const paths = selectedRule
    ? []
    : [
        ...(selected ? [] : overlay),
        ...ruleWinners
          .filter(({ lineId }) => lineId !== null)
          .map(({ positions }) => positions),
      ];
  const lineNames = new Map(
    value.lines.map(({ id }, index) => [id, `Line ${index + 1}`]),
  );

  return (
    <section
      className="studio-preview-card studio-paths"
      aria-label="Painted scenario"
    >
      <header className="studio-path-heading">
        <div>
          <small>Test grid</small>
          <h2>{value.winRules ? "Win Rules" : "Line wins"}</h2>
        </div>
        <div>
          <small>Round award</small>
          <output aria-label="Scenario award">
            {result ? formatAmount(result.total) : "—"}
          </output>
        </div>
      </header>
      <WinRulesEditor draft={draft} value={value} />
      <PathBoard
        label="Scenario grid"
        overlay={
          <PathOverlay
            lines={paths}
            {...(selected && { selected: selected.match.positions })}
            {...(selectedRule && {
              selected: selectedRule.positions,
              connectSelected: selectedRule.lineId !== null,
            })}
          />
        }
        cell={(reel, row, index) => {
          if (layout && !isActive(layout, [reel, row]))
            return (
              <span
                key={index}
                className="studio-inactive-cell"
                role="img"
                aria-label={`Inactive reel ${reel + 1}, row ${row + 1}`}
              />
            );
          const symbol = symbols.get(columns[reel]?.[row] ?? "");
          const paying = (
            selectedRule && selectedRule.disposition !== "accepted"
              ? []
              : highlighted
          ).some((positions) =>
            positions.some(
              ([column, position]) => column === reel && position === row,
            ),
          );
          return (
            <button
              key={index}
              type="button"
              aria-label={`Reel ${reel + 1}, row ${row + 1}, ${symbol?.name ?? "empty"}${paying ? ", paying" : ""}`}
              data-paying={paying}
              data-rejected={
                selectedRule?.disposition !== "accepted" &&
                selectedRule?.positions.some(
                  ([column, position]) => column === reel && position === row,
                )
              }
              onClick={() => {
                if (columns[reel]?.[row] === brush) return;
                views.columns.set(
                  columns.map((column, index) =>
                    index === reel
                      ? column.map((id, index) => (index === row ? brush : id))
                      : column,
                  ),
                );
              }}
            >
              {symbol && <SymbolGlyph symbol={symbol} />}
            </button>
          );
        }}
      />
      <div className="studio-path-heading">
        <div
          className="studio-preview-actions studio-path-brush"
          role="group"
          aria-label="Paint symbol"
        >
          <small>Paint</small>
          {palette.map((symbol) => (
            <button
              key={symbol.id}
              type="button"
              aria-label={`Paint ${symbol.name}`}
              title={symbol.name}
              aria-pressed={brush === symbol.id}
              onClick={() => views.brush.set(symbol.id)}
            >
              <SymbolGlyph symbol={symbol} />
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            views.columns.set(sample);
            views.trace.set(undefined);
          }}
        >
          Reset grid
        </button>
      </div>
      <p>
        Choose a symbol, then select a grid position. Manual scenarios can use
        unreachable grids and do not count toward seed quotas.
      </p>
      {!current && <p role="status">Evaluating grid…</p>}
      {current && "error" in current && (
        <div>
          <p role="alert" className="studio-path-warning">
            {current.error}
          </p>
          <button
            type="button"
            onClick={() => {
              setEvaluation(undefined);
              setAttempt((value) => value + 1);
            }}
          >
            Retry evaluation
          </button>
        </div>
      )}
      {result && (
        <section
          className="studio-scenario-trace"
          aria-label="Evaluation trace"
        >
          <h3>Evaluation trace</h3>
          {winners.length === 0 && ruleWinners.length === 0 && (
            <p>No qualifying win.</p>
          )}
          {ruleWinners.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              aria-pressed={selectedRule?.id === candidate.id}
              onClick={() =>
                views.trace.set(
                  selectedTrace === candidate.id ? undefined : candidate.id,
                )
              }
            >
              <span>
                {candidate.ruleId}
                {candidate.lineId &&
                  " · " +
                    (lineNames.get(candidate.lineId) ?? candidate.lineId)}{" "}
                · {symbols.get(candidate.symbolId)?.name ?? candidate.symbolId}
              </span>
              <strong>{formatAmount(candidate.amount)}</strong>
            </button>
          ))}
          {candidates && candidates.length > 0 && (
            <details>
              <summary>Rule match details</summary>
              <ul>
                {candidates.map((candidate) => (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      aria-pressed={selectedRule?.id === candidate.id}
                      onClick={() =>
                        views.trace.set(
                          selectedTrace === candidate.id
                            ? undefined
                            : candidate.id,
                        )
                      }
                    >
                      {candidate.ruleId} ·{" "}
                      {symbols.get(candidate.symbolId)?.name ??
                        candidate.symbolId}{" "}
                      · {candidate.positions.length} positions ·{" "}
                      {formatAmount(candidate.amount)} ·{" "}
                      {dispositionLabel[candidate.disposition]}
                    </button>
                    {candidate.bonuses.length > 0 && (
                      <small>
                        {formatAmount(candidate.base)} at{" "}
                        {candidate.multiplier.toString()}× · bonuses{" "}
                        {candidate.bonuses
                          .map(
                            ({ position: [reel, row], factor }) =>
                              factor +
                              "× at reel " +
                              (reel + 1) +
                              ", row " +
                              (row + 1),
                          )
                          .join("; ")}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {winners.map(({ lineId, match }) => (
            <button
              key={lineId}
              type="button"
              aria-pressed={selected?.lineId === lineId}
              onClick={() =>
                views.trace.set(selectedTrace === lineId ? undefined : lineId)
              }
            >
              <span>
                {lineNames.get(lineId)} ·{" "}
                {symbols.get(match.symbolId)?.name ?? match.symbolId} ×{" "}
                {match.count}
              </span>
              <strong>{formatAmount(match.amount)}</strong>
            </button>
          ))}
          {trace.length > 0 && (
            <details>
              <summary>Line match details</summary>
              <ul>
                {(selected
                  ? trace.filter(({ lineId }) => lineId === selected.lineId)
                  : trace
                ).map((line) => (
                  <li key={line.lineId}>
                    <strong>
                      {lineNames.get(line.lineId)} · {line.matchedPrefix}{" "}
                      matching
                    </strong>
                    {line.matches.length ? (
                      <ul>
                        {line.matches.map((match) => (
                          <li key={match.count}>
                            {match.count} positions ·{" "}
                            {formatAmount(match.amount)} ·{" "}
                            {match.disposition === "accepted"
                              ? "Paid"
                              : match.disposition === "stable-tie"
                                ? "Shorter tied match"
                                : "Lower award"}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      " · No qualifying award"
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      <div className="studio-preview-actions studio-path-tools">
        <button type="button" onClick={editLines}>
          Edit paylines
        </button>
        <button type="button" onClick={openPaytable}>
          Open paytable
        </button>
      </div>
    </section>
  );
}
