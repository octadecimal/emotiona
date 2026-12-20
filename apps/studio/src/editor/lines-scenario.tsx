import { useEffect, useState } from "react";
import type { GridDimensions } from "../round-contract/composed";
import { activeCells, isActive } from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import {
  betweenModes,
  choice,
  directions,
  dispositionLabel,
} from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import { formatAmount } from "../round-player/frame";
import { signal, useStudioValue } from "../model/draft";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import {
  activeLines,
  draftDimensions,
  isDefaultDimensions,
  linesAuthoringJson,
} from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { evaluateScenario } from "./lines-scenario-client";
import type { ScenarioResult } from "./lines-scenario-client";
import { ModeInheritanceBar } from "../stage-kit/mode-inheritance-bar";
import { effectiveModeId, resolveModeDraft } from "../model/mode-overrides";
import { PathBoard, PathOverlay } from "./path-board";
import type { EditorProps } from "../model/registry";
import { emitTourEvent } from "../stage-kit/signals";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import {
  commitWinRules,
  editableWinRules,
  winRuleLabels,
  winRulesBuffer,
  WinRulesEditor,
} from "./win-rules-editor";

type Draft = EditorProps<LinesDraft>["draft"];
type Rule = WinRules["rules"][number];

const classicSample = [
  ["diamond", "cherry", "bell"],
  ["diamond", "diamond", "bell"],
  ["diamond", "cherry", "diamond"],
  ["star", "diamond", "star"],
  ["diamond", "star", "lemon"],
];

function buildSampleColumns(
  dimensions: GridDimensions,
  palette: readonly LinesSymbol[],
  layout?: Layout,
): (string | null)[][] {
  const symbolIds = new Set(palette.map(({ id }) => id));
  const fallback = palette[0]?.id ?? "";
  const primary = symbolIds.has("diamond") ? "diamond" : fallback;
  if (
    isDefaultDimensions(dimensions) &&
    ["diamond", "cherry", "bell", "star", "lemon"].every((id) =>
      symbolIds.has(id),
    )
  ) {
    return classicSample.map((column, reel) =>
      column.map((id, row) =>
        layout && !isActive(layout, [reel, row]) ? null : id,
      ),
    );
  }
  const bottom = Math.max(0, dimensions.rows - 1);
  return Array.from({ length: dimensions.reels }, (_, reel) =>
    Array.from({ length: dimensions.rows }, (_, row) => {
      if (layout && !isActive(layout, [reel, row])) return null;
      if (row === 0) return primary;
      const valleyRow =
        dimensions.reels > 1
          ? Math.round(
              (1 - Math.abs((2 * reel) / (dimensions.reels - 1) - 1)) * bottom,
            )
          : 0;
      if (row === valleyRow) return primary;
      return palette[(reel + row) % palette.length]?.id ?? fallback;
    }),
  );
}

function columnsMatchShape(
  columns: readonly (readonly (string | null)[])[],
  dimensions: GridDimensions,
  layout?: Layout,
): boolean {
  if (columns.length !== dimensions.reels) return false;
  for (let reel = 0; reel < dimensions.reels; reel++) {
    const column = columns[reel];
    if (!column || column.length !== dimensions.rows) return false;
    for (let row = 0; row < dimensions.rows; row++) {
      const active = !layout || isActive(layout, [reel, row]);
      if (active && column[row] === null) return false;
      if (!active && column[row] !== null) return false;
    }
  }
  return true;
}

function createScenarioView() {
  return {
    columns: signal<readonly (readonly (string | null)[])[] | undefined>(
      undefined,
    ),
    brush: signal("diamond"),
    trace: signal<string | undefined>(undefined),
    selectedRuleId: signal<string | undefined>(undefined),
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

export function selectScenarioRule(
  draft: Draft,
  ruleId: string,
  symbolId: string,
) {
  const view = scenarioView(draft);
  view.selectedRuleId.set(ruleId);
  view.brush.set(symbolId);
}

function ruleTitle(
  rule: Rule,
  symbols: ReadonlyMap<string, LinesSymbol>,
): string {
  const single =
    rule.symbols.length === 1 ? symbols.get(rule.symbols[0] ?? "")?.name : "";
  switch (rule.kind) {
    case "line":
      return single ? `${single} line wins` : "Line wins";
    case "ways":
      return single ? `${single} ways` : "All ways";
    case "scatter":
      return single ? `${single} scatter` : "Scatter";
    case "count":
      return single ? `${single} count` : "Symbol count";
    case "cluster":
      return single ? `${single} cluster` : "Cluster";
    case "pattern":
      return single ? `${single} patterns` : "Custom patterns";
  }
}

function ruleSubtitle(rule: Rule, activeLineCount: number): string {
  const direction = (
    winRuleLabels[rule.direction] ?? rule.direction
  ).toLowerCase();
  switch (rule.kind) {
    case "line":
      return rule.direction === "left-to-right"
        ? `Base lines · ${activeLineCount} enabled`
        : `Base lines · ${activeLineCount} enabled · ${direction}`;
    case "ways":
      return `Consecutive reels · ${direction}`;
    case "scatter":
      return `${rule.minimum} or more anywhere`;
    case "count":
      return `Exact count anywhere`;
    case "cluster":
      return `Connected · ${rule.adjacency === "diagonal" ? "edges & corners" : "edges only"}`;
    case "pattern": {
      const count = rule.patterns?.length ?? 0;
      return `Custom · ${count} ${count === 1 ? "pattern" : "patterns"}`;
    }
  }
}

function ruleIconSymbol(
  rule: Rule,
  symbols: ReadonlyMap<string, LinesSymbol>,
  palette: readonly LinesSymbol[],
): LinesSymbol | undefined {
  const explicit = rule.symbols[0] ? symbols.get(rule.symbols[0]) : undefined;
  return explicit ?? symbols.get("diamond") ?? palette[0];
}

function ruleDescription(
  rule: Rule,
  symbols: ReadonlyMap<string, LinesSymbol>,
): string {
  const names = rule.symbols
    .map((id) => symbols.get(id)?.name ?? id)
    .join(", ");
  switch (rule.kind) {
    case "scatter":
      return `${rule.minimum} or more ${names || "qualifying symbols"} anywhere pay once.`;
    case "count":
      return `Exact counts of ${names || "qualifying symbols"} anywhere on the grid pay.`;
    case "cluster":
      return `Connected groups of ${rule.minimum}+ ${names || "qualifying symbols"} (${rule.adjacency === "diagonal" ? "edges and corners" : "edges only"}) pay at their exact size.`;
    case "pattern":
      return `Matching ${names || "qualifying symbols"} on configured active cell patterns pay regardless of paylines.`;
    case "ways":
      return `Count ${names || "qualifying symbols"} on consecutive reels. Multiply counts per reel and pay the longest qualifying match.`;
    case "line":
      return "Each enabled line uses its longest match. A disabled award pays zero.";
  }
}

function QuickAwardField({
  label,
  value,
  disabled = false,
  onCommit,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onCommit: (next: string) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <label>
      {label}
      <input
        type="number"
        min="0.1"
        step="0.1"
        required
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setText(next);
        }}
        onBlur={() => {
          if (!disabled && text.trim() && text !== value) onCommit(text.trim());
        }}
        onKeyDown={(event) => {
          if (
            !disabled &&
            event.key === "Enter" &&
            text.trim() &&
            text !== value
          ) {
            event.preventDefault();
            onCommit(text.trim());
          }
        }}
      />
    </label>
  );
}

function ScenarioStageInspector({
  rule,
  reels,
  symbols,
  activeLineCount,
  resultSummary,
  ruleAwardText,
  error,
  readOnly,
  modeLabel,
  onUpdateRule,
  editLines,
  openPaytable,
}: {
  rule: Rule;
  reels: number;
  symbols: ReadonlyMap<string, LinesSymbol>;
  activeLineCount: number;
  resultSummary: string;
  ruleAwardText: string;
  error: string;
  readOnly: boolean;
  modeLabel: string;
  onUpdateRule: (label: string, patch: Partial<Rule>) => void;
  editLines: () => void;
  openPaytable: () => void;
}) {
  const title = ruleTitle(rule, symbols);
  const minLineOptions = Array.from({ length: reels }, (_, index) => index + 1);
  const lineMinValue = Math.max(1, Math.min(reels, rule.minimum));

  return (
    <div className="studio-path-inspector">
      <h2>{title}</h2>
      <div className="studio-path-rule-pill">● Enabled</div>
      <div className="studio-preview-line">
        {rule.kind === "line" ? (
          <>
            <h3>Base lines</h3>
            <button
              type="button"
              className="studio-preview-outline studio-preview-full"
              onClick={editLines}
            >
              Edit {activeLineCount} active lines →
            </button>
            <label>
              Direction
              <select
                value={rule.direction}
                disabled={readOnly}
                onChange={(event) =>
                  onUpdateRule("Change win rule direction", {
                    direction: choice(event.currentTarget.value, directions),
                  })
                }
              >
                {directions.map((option) => (
                  <option key={option} value={option}>
                    {winRuleLabels[option]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Minimum matches
              <select
                value={String(lineMinValue)}
                disabled={readOnly}
                onChange={(event) => {
                  const minimum = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(minimum) &&
                    minimum >= 1 &&
                    minimum <= reels
                  )
                    onUpdateRule("Change minimum matches", { minimum });
                }}
              >
                {minLineOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {readOnly
                ? `Inherited from Base game. Override ${modeLabel} win rules to edit.`
                : "Each enabled line uses its longest match. A disabled award pays zero."}
            </p>
          </>
        ) : rule.kind === "ways" ? (
          <>
            <h3>All ways</h3>
            <p>{ruleDescription(rule, symbols)}</p>
            <label>
              Direction
              <select
                value={rule.direction}
                disabled={readOnly}
                onChange={(event) =>
                  onUpdateRule("Change win rule direction", {
                    direction: choice(event.currentTarget.value, directions),
                  })
                }
              >
                {directions.map((option) => (
                  <option key={option} value={option}>
                    {winRuleLabels[option]}
                  </option>
                ))}
              </select>
            </label>
            {rule.awards.map((award, index) => (
              <QuickAwardField
                key={`${rule.id}:${award.count}:${award.amount}`}
                label={
                  rule.awards.length > 1
                    ? `Award × (${award.count} hits)`
                    : "Award ×"
                }
                value={award.amount}
                disabled={readOnly}
                onCommit={(amount) =>
                  onUpdateRule("Update grid award", {
                    awards: rule.awards.map((entry, offset) =>
                      offset === index ? { ...entry, amount } : entry,
                    ),
                  })
                }
              />
            ))}
          </>
        ) : (
          <>
            <p>{ruleDescription(rule, symbols)}</p>
            {rule.awards.map((award, index) => (
              <QuickAwardField
                key={`${rule.id}:${award.count}:${award.amount}`}
                label={
                  rule.awards.length > 1
                    ? `Award × (${award.count} hits)`
                    : "Award ×"
                }
                value={award.amount}
                disabled={readOnly}
                onCommit={(amount) =>
                  onUpdateRule("Update grid award", {
                    awards: rule.awards.map((entry, offset) =>
                      offset === index ? { ...entry, amount } : entry,
                    ),
                  })
                }
              />
            ))}
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="studio-path-warning">
          {error}
        </p>
      )}
      <div className="studio-preview-line">
        <h3>Test result</h3>
        <p>{resultSummary}</p>
        <div className="studio-path-row">
          <span>Rule award</span>
          <b>{ruleAwardText}</b>
        </div>
      </div>
      {(rule.kind === "line" || rule.kind === "ways") && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={openPaytable}
        >
          Open paytable →
        </button>
      )}
      <p>Manual test only. This grid may not occur on the current strips.</p>
    </div>
  );
}

export function ScenarioInspector({ draft }: { draft: Draft }) {
  const view = useStudioValue(gameView(draft));
  const { value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const value = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  ).draft;
  if (view === "Win Rules") return null;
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
        <p>{activeLines(value.lines).length} enabled paths · Left to right</p>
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
  const { value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  );
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.winRules;
  const { openInspector } = useStageInspector();
  const views = scenarioView(draft);
  const buffer = winRulesBuffer(draft);
  const pendingRules = useStudioValue(buffer);
  const settings = editableWinRules(
    value.winRules,
    readOnly ? undefined : pendingRules,
  );
  const painted = useStudioValue(views.columns);
  const selectedBrush = useStudioValue(views.brush);
  const selectedTrace = useStudioValue(views.trace);
  const selectedRuleId = useStudioValue(views.selectedRuleId);
  const [attempt, setAttempt] = useState(0);
  const [evaluation, setEvaluation] = useState<Evaluation>();
  const [ruleError, setRuleError] = useState("");
  const palette = value.symbols.filter(({ enabled }) => enabled);
  const fallback = palette[0]?.id ?? "";
  const symbols = new Map(palette.map((symbol) => [symbol.id, symbol]));
  const brush = symbols.has(selectedBrush) ? selectedBrush : fallback;
  const dimensions = draftDimensions(value);
  const layout = value.winRules?.layout;
  const layoutKey = layout
    ? `${layout.heights.join(",")}:${layout.inactive.map(([c, r]) => `${c},${r}`).join(";")}`
    : "full";
  const shapeKey = `${dimensions.reels}x${dimensions.rows}:${layoutKey}`;
  const rawColumns =
    painted && columnsMatchShape(painted, dimensions, layout)
      ? painted
      : buildSampleColumns(dimensions, palette, layout);
  const activeColumns = rawColumns.map((column, reel) =>
    column.map((id, row) => {
      if (layout && !isActive(layout, [reel, row])) return null;
      return id !== null && symbols.has(id) ? id : fallback;
    }),
  );
  const body = `{"draft":${linesAuthoringJson(rootValue)},"columns":${JSON.stringify(activeColumns)},"modeId":${JSON.stringify(resolved.modeId)}}`;

  useEffect(() => {
    const stored = views.columns.get();
    if (stored && !columnsMatchShape(stored, dimensions, layout)) {
      views.columns.set(undefined);
      views.trace.set(undefined);
    }
  }, [shapeKey, views, dimensions, layout]);

  useEffect(() => {
    const controller = new AbortController();
    void evaluateScenario(body, controller.signal, dimensions).then(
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
  }, [body, attempt, dimensions]);

  const current = evaluation?.body === body ? evaluation : undefined;
  const evaluating = !current;
  const result = current && "result" in current ? current.result : undefined;
  const displayResult =
    result ??
    (evaluation && "result" in evaluation ? evaluation.result : undefined);
  const trace = displayResult?.trace ?? [];
  const candidates = displayResult?.candidates;
  const ruleWinners =
    candidates?.filter(({ disposition }) => disposition === "accepted") ?? [];
  const selectedCandidate = candidates?.find(({ id }) => id === selectedTrace);
  const winners = trace.flatMap((line) => {
    const match = line.matches.find(
      ({ disposition }) => disposition === "accepted",
    );
    return match ? [{ lineId: line.lineId, match }] : [];
  });
  const selectedLine = winners.find(({ lineId }) => lineId === selectedTrace);

  const activeRule =
    settings.rules.find((rule) => rule.id === selectedRuleId) ??
    settings.rules[0];
  const committedRuleIds = new Set(
    value.winRules?.rules.map((rule) => rule.id) ?? [],
  );
  const isClassic = value.winRules === undefined;
  const activeLineCount = activeLines(value.lines).length;

  const lineNames = new Map(
    value.lines.map(({ id }, index) => [id, `Line ${index + 1}`]),
  );
  const shortLineNames = new Map(
    value.lines.map(({ id }, index) => [id, `L${index + 1}`]),
  );

  function ruleAmount(rule: Rule): bigint | undefined {
    if (!result) return undefined;
    if (isClassic) return rule.kind === "line" ? result.total : undefined;
    if (!committedRuleIds.has(rule.id)) return undefined;
    return ruleWinners
      .filter((candidate) => candidate.ruleId === rule.id)
      .reduce((sum, candidate) => sum + candidate.amount, 0n);
  }

  function ruleSummary(rule: Rule): string {
    if (!result) return "Evaluating grid…";
    if (isClassic) {
      return (
        winners
          .map(
            ({ lineId, match }) =>
              `${shortLineNames.get(lineId) ?? lineId} ${formatAmount(match.amount)}`,
          )
          .join(" + ") || "No qualifying win"
      );
    }
    if (!committedRuleIds.has(rule.id)) {
      return "Apply win rules to evaluate this rule.";
    }
    const matching = ruleWinners.filter(
      (candidate) => candidate.ruleId === rule.id,
    );
    if (matching.length === 0) return "No qualifying win";
    return matching
      .map((candidate) =>
        candidate.lineId
          ? `${shortLineNames.get(candidate.lineId) ?? candidate.lineId} ${formatAmount(candidate.amount)}`
          : `${symbols.get(candidate.symbolId)?.name ?? candidate.symbolId} · ${candidate.positions.length} positions · ${formatAmount(candidate.amount)}`,
      )
      .join(" + ");
  }

  const scopedRuleWinners =
    !isClassic && activeRule && committedRuleIds.has(activeRule.id)
      ? ruleWinners.filter((candidate) => candidate.ruleId === activeRule.id)
      : ruleWinners;

  const overlay = selectedLine
    ? [selectedLine.match.positions]
    : winners.map(({ match }) => match.positions);
  const highlighted = selectedCandidate
    ? [selectedCandidate.positions]
    : [...overlay, ...scopedRuleWinners.map(({ positions }) => positions)];
  const paths = selectedCandidate
    ? []
    : [
        ...(selectedLine ? [] : overlay),
        ...scopedRuleWinners
          .filter(({ lineId }) => lineId !== null)
          .map(({ positions }) => positions),
      ];

  const overlayLines =
    selectedCandidate || selectedLine ? [] : paths.slice(0, -1);
  const overlaySelected = selectedCandidate
    ? selectedCandidate.positions
    : selectedLine
      ? selectedLine.match.positions
      : paths.at(-1);

  function updateSettings(
    label: string,
    updater: (current: WinRules) => WinRules,
  ) {
    if (readOnly) return;
    const next = updater(settings);
    if (pendingRules) {
      buffer.set(next);
      draft.setPending(true, "game", () => buffer.set(undefined));
      setRuleError("");
      return;
    }
    try {
      commitWinRules(draft, label, next, resolved.modeId);
      setRuleError("");
    } catch (error) {
      setRuleError(
        error instanceof Error ? error.message : "Check the rule settings.",
      );
    }
  }

  const activeRuleAward = activeRule ? ruleAmount(activeRule) : undefined;

  return (
    <>
      <section
        className="studio-preview-card studio-paths"
        data-tour="win-rules-workspace"
        aria-label="Painted scenario"
      >
        <ModeInheritanceBar
          draft={draft}
          resolved={resolved}
          section="winRules"
          onTransition={() => {
            buffer.set(undefined);
            setRuleError("");
          }}
        />
        <header className="studio-path-heading">
          <div>
            <div className="studio-path-eyebrow">Test grid</div>
            <h2>{activeRule ? ruleTitle(activeRule, symbols) : "Line wins"}</h2>
          </div>
          <div className="studio-path-award-summary">
            <span
              className={`studio-path-spinner${evaluating ? " is-active" : ""}`}
              aria-hidden="true"
            />
            <small>Round award</small>
            <output
              className="studio-path-big-win"
              aria-label="Scenario award"
              aria-busy={evaluating || undefined}
              data-evaluating={evaluating ? "true" : undefined}
            >
              {displayResult ? formatAmount(displayResult.total) : "—"}
            </output>
          </div>
        </header>
        <PathBoard
          label="Scenario grid"
          tourTarget="win-rules-grid"
          dimensions={dimensions}
          overlay={
            <PathOverlay
              dimensions={dimensions}
              lines={overlayLines}
              {...(overlaySelected && {
                selected: overlaySelected,
                traceKey: overlaySelected
                  .map(([reel, row]) => `${reel}${row}`)
                  .join("-"),
                connectSelected: selectedCandidate
                  ? selectedCandidate.lineId !== null
                  : true,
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
            const currentId = activeColumns[reel]?.[row] ?? "";
            const symbol = symbols.get(currentId);
            const paying = (
              selectedCandidate && selectedCandidate.disposition !== "accepted"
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
                  selectedCandidate?.disposition !== "accepted" &&
                  selectedCandidate?.positions.some(
                    ([column, position]) => column === reel && position === row,
                  )
                }
                onClick={() => {
                  emitTourEvent({ type: "win-rules:interact" });
                  if (currentId === brush) return;
                  views.columns.set(
                    activeColumns.map((column, colIndex) =>
                      colIndex === reel
                        ? column.map((id, rowIndex) =>
                            rowIndex === row ? brush : id,
                          )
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
        <div className="studio-path-heading studio-path-paint-row">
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
                className={
                  brush === symbol.id ? "studio-preview-soft" : undefined
                }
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
            className="studio-preview-outline"
            onClick={() => {
              views.columns.set(
                buildSampleColumns(dimensions, palette, layout),
              );
              views.trace.set(undefined);
            }}
          >
            Reset grid
          </button>
        </div>
        <p className="studio-path-tip">
          Choose a symbol, then select a grid position. Manual scenarios can use
          unreachable grids and do not count toward seed quotas.
        </p>
        {evaluating && (
          <span className="studio-preview-sr-only" role="status">
            Evaluating grid…
          </span>
        )}
        {current && "error" in current && (
          <div>
            <p role="alert" className="studio-path-warning">
              {current.error}
            </p>
            <button
              type="button"
              className="studio-preview-outline"
              onClick={() => {
                setEvaluation(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              Retry evaluation
            </button>
          </div>
        )}
        <div
          className="studio-path-ruleset"
          role="group"
          aria-label="Win rules"
          data-tour="win-rules-cards"
        >
          {settings.rules.map((rule) => {
            const glyph = ruleIconSymbol(rule, symbols, palette);
            const amt = ruleAmount(rule);
            const selected = activeRule?.id === rule.id;
            return (
              <button
                key={rule.id}
                type="button"
                className="studio-path-rule"
                aria-pressed={selected}
                onClick={() => {
                  views.selectedRuleId.set(rule.id);
                  views.trace.set(undefined);
                  emitTourEvent({ type: "win-rules:interact" });
                  openInspector();
                }}
              >
                {glyph && <SymbolGlyph symbol={glyph} />}
                <span className="studio-path-rule-body">
                  <b>{ruleTitle(rule, symbols)}</b>
                  <small>{ruleSubtitle(rule, activeLineCount)}</small>
                </span>
                <span className="studio-path-rule-amt">
                  {amt !== undefined ? formatAmount(amt) : "—"}
                </span>
              </button>
            );
          })}
        </div>
        <div className="studio-preview-line studio-path-heading">
          <b>Across rules</b>
          <select
            aria-label="Award resolution"
            disabled={readOnly}
            value={settings.between}
            onChange={(event) => {
              const between = choice(event.currentTarget.value, betweenModes);
              if (between === settings.between) return;
              updateSettings("Change award resolution", (current) => ({
                ...current,
                between,
              }));
            }}
          >
            <option value="sum">Add all awards</option>
            <option value="highest">Highest only</option>
            <option value="priority">First paying rule by priority</option>
          </select>
        </div>
        <div className="studio-preview-line studio-path-disclosures">
          <WinRulesEditor draft={draft} value={value} resolved={resolved} />
          {displayResult &&
            (trace.length > 0 || (candidates && candidates.length > 0)) && (
              <section
                className="studio-scenario-trace"
                aria-label="Evaluation trace"
              >
                {candidates && candidates.length > 0 && (
                  <details>
                    <summary>Rule match details</summary>
                    <ul>
                      {candidates.map((candidate) => (
                        <li key={candidate.id}>
                          <button
                            type="button"
                            aria-pressed={
                              selectedCandidate?.id === candidate.id
                            }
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
                {trace.length > 0 && (
                  <details>
                    <summary>Line match details</summary>
                    {winners.length > 0 && (
                      <div className="studio-scenario-winners">
                        {winners.map(({ lineId, match }) => (
                          <button
                            key={lineId}
                            type="button"
                            aria-pressed={selectedLine?.lineId === lineId}
                            onClick={() =>
                              views.trace.set(
                                selectedTrace === lineId ? undefined : lineId,
                              )
                            }
                          >
                            <span>
                              {lineNames.get(lineId)} ·{" "}
                              {symbols.get(match.symbolId)?.name ??
                                match.symbolId}{" "}
                              × {match.count}
                            </span>
                            <strong>{formatAmount(match.amount)}</strong>
                          </button>
                        ))}
                      </div>
                    )}
                    <ul>
                      {(selectedLine
                        ? trace.filter(
                            ({ lineId }) => lineId === selectedLine.lineId,
                          )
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
        </div>
      </section>
      {activeRule && (
        <StageInspector title="Inspector">
          <ScenarioStageInspector
            rule={activeRule}
            reels={dimensions.reels}
            symbols={symbols}
            activeLineCount={activeLineCount}
            resultSummary={ruleSummary(activeRule)}
            ruleAwardText={
              activeRuleAward !== undefined
                ? formatAmount(activeRuleAward)
                : "—"
            }
            error={ruleError}
            readOnly={readOnly}
            modeLabel={resolved.modeLabel}
            onUpdateRule={(label, patch) =>
              updateSettings(label, (current) => ({
                ...current,
                rules: current.rules.map((entry) =>
                  entry.id === activeRule.id ? { ...entry, ...patch } : entry,
                ),
              }))
            }
            editLines={editLines}
            openPaytable={openPaytable}
          />
        </StageInspector>
      )}
    </>
  );
}
