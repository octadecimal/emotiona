import { useState } from "react";
import { art, symbolArt } from "../../symbols/editor/authoring";
import { formatDecimalUnits } from "../../symbols/exact";
import { PaylineEditor } from "../../symbols/paylines/payline-editor";
import type { PaylineAction } from "../../symbols/paylines/payline-draft";
import { applyReelEdit } from "../editor/reel-edits";
import { ReelEditor } from "../editor/reel-editor";
import { editDraftPaths, referencedReels, REEL_BOUNDS } from "./draft";
import type { RawReelDraft, RawReelSymbol } from "./draft";
import {
  returnKey,
  scoreReels,
  stakeCount,
  totalAward,
  visibleReels,
} from "./score-reels";
import type { ReelModel } from "./wire";

type ChangeDraft = (draft: RawReelDraft) => void;

export function ReelAuthoring({
  draft,
  model,
  onChange,
  proposed = false,
}: {
  draft: RawReelDraft;
  model?: ReelModel | undefined;
  onChange: ChangeDraft;
  proposed?: boolean;
}) {
  const [selectedLine, setSelectedLine] = useState<string | null>(
    draft.lines.selectedId,
  );
  const { rows } = draft.lines.dimensions;
  const path =
    draft.lines.paths.find(({ id }) => id === selectedLine) ??
    draft.lines.paths[0];
  const lines = { ...draft.lines, selectedId: path?.id ?? null };
  const pathIndex = path ? draft.lines.paths.indexOf(path) : -1;

  function editPath(action: PaylineAction) {
    if (action.type === "select") {
      setSelectedLine(action.id);
      return;
    }
    const input = { ...draft, lines };
    const next = editDraftPaths(input, action);
    if (next !== input) {
      setSelectedLine(next.lines.selectedId);
      onChange({
        ...next,
        lines: { ...next.lines, selectedId: draft.lines.selectedId },
      });
    }
  }

  return (
    <>
      <ReelEditor
        heading={proposed ? "Proposed reels" : "Ordered strips"}
        showToolbar={false}
        rows={rows}
        strips={draft.strips}
        symbols={draft.symbols.map(({ id, art: key }, index) => ({
          id,
          label: id,
          art: symbolArt(key),
          tone: index % 2 ? "rose" : "mint",
        }))}
        onEdit={(edit) => {
          const strips = applyReelEdit(draft.strips, rows, edit);
          if (strips !== draft.strips) onChange({ ...draft, strips });
        }}
        {...(draft.mode === "lines" && path && { highlightedRows: path.rows })}
        {...(model &&
          !proposed && {
            previewDetails: (stops) => (
              <WindowAwards model={model} stops={stops} pathIndex={pathIndex} />
            ),
          })}
      />
      {draft.mode === "lines" && (
        <PaylineEditor
          draft={lines}
          bounds={REEL_BOUNDS}
          onAction={editPath}
          showResize={false}
        />
      )}
    </>
  );
}

function WindowAwards({
  model,
  stops,
  pathIndex,
}: {
  model: ReelModel;
  stops: readonly number[];
  pathIndex: number;
}) {
  const result = scoreReels(model, visibleReels(model, stops));
  const awards =
    model.rules.mode === "lines"
      ? result.filter(({ path }) => path === pathIndex)
      : result;
  return (
    <details className="reel-draft-window-awards">
      <summary>
        Window awards · {returnKey(totalAward(result), stakeCount(model))}×
      </summary>
      {model.rules.mode === "lines" && (
        <p>
          Line {pathIndex + 1} ·{" "}
          {awards.length === 0 ? "No award" : "Selected award"}
        </p>
      )}
      {model.rules.mode === "any" && awards.length === 0 && <p>No award</p>}
      {awards.map(({ symbol, count, threshold, award, edge }) => (
        <p key={symbol}>
          {model.symbols[symbol]?.name} · {count} matched · tier {threshold} ·{" "}
          {formatDecimalUnits(award, 2)}×{edge ? ` from the ${edge}` : ""}
        </p>
      ))}
    </details>
  );
}

export function ReelSymbols({
  draft,
  onChange,
  issue,
}: {
  draft: RawReelDraft;
  onChange: ChangeDraft;
  issue?: { path: string; message: string } | undefined;
}) {
  const [selected, setSelected] = useState(draft.symbols[0]?.id);
  const [newId, setNewId] = useState("");
  const [removalAttempt, setRemovalAttempt] = useState<string>();
  const symbol =
    draft.symbols.find(({ id }) => id === selected) ?? draft.symbols[0];
  if (!symbol) return null;
  const reels = referencedReels(draft, symbol.id);
  const error =
    removalAttempt === symbol.id
      ? reels.length
        ? `Replace ${symbol.id} on reels ${reels.join(", ")} before removing it.`
        : draft.symbols.length <= 2
          ? "Keep at least two symbols."
          : ""
      : "";
  const onSymbol = (next: RawReelSymbol) =>
    onChange({
      ...draft,
      symbols: draft.symbols.map((item) =>
        item.id === symbol.id ? next : item,
      ),
    });
  const proposedId =
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/u.test(newId) &&
    !draft.symbols.some(({ id }) => id === newId);
  const orderedIds = draft.symbols.map(({ id }) => id).sort();
  const symbolPath = `/model/symbols/${orderedIds.indexOf(symbol.id)}`;

  function remove() {
    if (!symbol || reels.length || draft.symbols.length <= 2) return;
    onChange({
      ...draft,
      symbols: draft.symbols.filter(({ id }) => id !== symbol.id),
    });
  }

  return (
    <section className="reel-draft-card" aria-label="Symbols and awards">
      <h2>Symbols and awards</h2>
      {issue && (
        <p role="alert" className="reel-draft-error">
          {issue.message}
        </p>
      )}
      <div className="reel-draft-fields">
        <label>
          Edit symbol
          <select
            value={symbol.id}
            onChange={(event) => {
              setSelected(event.currentTarget.value);
              setRemovalAttempt(undefined);
            }}
          >
            {draft.symbols.map(({ id, name }) => (
              <option key={id} value={id}>
                {id} · {name || "Untitled"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Symbol name
          <input
            value={symbol.name}
            aria-invalid={issue?.path === symbolPath + "/name"}
            onChange={(event) =>
              onSymbol({ ...symbol, name: event.currentTarget.value })
            }
          />
        </label>
        <label>
          Symbol art
          <select
            value={symbol.art}
            aria-invalid={issue?.path === symbolPath + "/art"}
            onChange={(event) =>
              onSymbol({ ...symbol, art: event.currentTarget.value })
            }
          >
            {!art.some(([key]) => key === symbol.art) && (
              <option value={symbol.art}>{symbol.art}</option>
            )}
            {art.map(([key, glyph]) => (
              <option key={key} value={key}>
                {glyph} {key}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="reel-draft-actions">
        <label>
          New symbol ID
          <input
            value={newId}
            onChange={(event) => setNewId(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          disabled={!proposedId || draft.symbols.length >= 16}
          onClick={() => {
            setSelected(newId);
            onChange({
              ...draft,
              symbols: [
                ...draft.symbols,
                { id: newId, name: newId, art: "star", tiers: [] },
              ],
            });
            setNewId("");
          }}
        >
          Add symbol
        </button>
        <button
          type="button"
          aria-describedby="reel-symbol-removal"
          onClick={() => {
            if (reels.length || draft.symbols.length <= 2)
              setRemovalAttempt(symbol.id);
            else remove();
          }}
        >
          Remove symbol
        </button>
      </div>
      <p
        id="reel-symbol-removal"
        className={error ? "reel-draft-error" : "reel-draft-muted"}
      >
        {error ||
          (reels.length
            ? `${symbol.id} appears on reels ${reels.join(", ")}.`
            : `${symbol.id} has no stops.`)}
      </p>
      <h3>{symbol.id} award tiers</h3>
      {symbol.tiers.map((tier, index) => (
        <div className="reel-draft-actions" key={index}>
          <label>
            Match count {index + 1}
            <input
              inputMode="numeric"
              value={tier.count}
              aria-invalid={
                issue?.path === `${symbolPath}/tiers/${index}/count`
              }
              onChange={(event) => {
                const count = event.currentTarget.value;
                onSymbol({
                  ...symbol,
                  tiers: symbol.tiers.map((item, row) =>
                    row === index ? { ...item, count } : item,
                  ),
                });
              }}
            />
          </label>
          <label>
            Award {index + 1} (× stake)
            <input
              inputMode="decimal"
              value={tier.award}
              aria-invalid={
                issue?.path === `${symbolPath}/tiers/${index}/award`
              }
              onChange={(event) => {
                const award = event.currentTarget.value;
                onSymbol({
                  ...symbol,
                  tiers: symbol.tiers.map((item, row) =>
                    row === index ? { ...item, award } : item,
                  ),
                });
              }}
            />
          </label>
          <button
            type="button"
            aria-label={`Remove tier ${index + 1}`}
            onClick={() =>
              onSymbol({
                ...symbol,
                tiers: symbol.tiers.filter((_, row) => row !== index),
              })
            }
          >
            Remove tier
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          onSymbol({
            ...symbol,
            tiers: [
              ...symbol.tiers,
              {
                count: String(Number(symbol.tiers.at(-1)?.count ?? "2") + 1),
                award: symbol.tiers.at(-1)?.award ?? "1",
              },
            ],
          })
        }
      >
        Add tier
      </button>
    </section>
  );
}
