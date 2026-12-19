import { useRef, useState } from "react";
import { useStudioSelector, useStudioValue } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import {
  fitArrangementHelp,
  fitCountScope,
  geneticGeneSupport,
} from "../fit/fit-settings";
import { gameView } from "../model/lines-game-view";
import type { LinesDraft, LinesSymbol, ReelStop } from "../model/lines-draft";
import {
  editModeSection,
  effectiveModeId,
  modeEditLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import type { ResolvedModeDraft } from "../model/mode-overrides";
import {
  countStops,
  maxReelLength,
  reelConstraints,
  resizeReels,
  setReelConstraints,
} from "../model/reel-constraints";
import { isLocked, toggleStopLock } from "../model/reel-edits";
import type { StopEdit } from "../model/reel-edits";
import { ReelFrequencyControls } from "./reel-frequency-controls";
import { ReelLengthControls } from "./reel-length-controls";
import { reelWeightRows, regenerateReel } from "../model/reel-weighting";
import { findOnReel, reelViewing, selectedStop } from "../model/reel-viewing";
import type { EditorProps } from "../model/registry";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import { SymbolDetails } from "./symbol-inspector";

interface Notice {
  readonly kind: "ok" | "error";
  readonly message: string;
}

function RebuildReelForm({
  length,
  pending,
  onRebuild,
}: {
  length: number;
  pending: boolean;
  onRebuild: (nextLength: number) => void;
}) {
  const [lengthText, setLengthText] = useState(String(length));
  const inputRef = useRef<HTMLInputElement>(null);

  function submit() {
    const input = inputRef.current;
    if (input && !input.reportValidity()) return;
    const parsed = Number(lengthText);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxReelLength)
      return;
    onRebuild(parsed);
  }

  return (
    <form
      className="studio-reel-rebuild"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="studio-reel-inspector-field">
        Strip length
        <input
          ref={inputRef}
          type="number"
          min={1}
          max={maxReelLength}
          step={1}
          required
          disabled={pending}
          value={lengthText}
          onChange={(event) => setLengthText(event.currentTarget.value)}
        />
      </label>
      <button
        type="submit"
        className="studio-preview-primary studio-preview-full"
        disabled={pending}
      >
        Rebuild this reel
      </button>
    </form>
  );
}

function DrawSourceDisclosure({
  source,
  disabled,
  defaultOpen,
  onChangeSource,
}: {
  source: "cyclic" | "independent";
  disabled: boolean;
  defaultOpen?: boolean;
  onChangeSource: (source: string) => void;
}) {
  return (
    <details className="studio-reel-lengths" open={defaultOpen}>
      <summary>Draw source</summary>
      <label className="studio-reel-field">
        Source
        <select
          aria-label="Draw source"
          value={source}
          disabled={disabled}
          onChange={(event) => onChangeSource(event.target.value)}
        >
          <option value="cyclic">Cyclic reel strips</option>
          <option value="independent">Independent cells</option>
        </select>
      </label>
    </details>
  );
}

function ReelSymbolSummary({
  draft,
  inspect,
  openStage,
  available,
  resolved,
  revisionId,
  pending,
  reel,
  position,
  symbol,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  inspect: EditorProps<LinesDraft>["inspect"];
  openStage: EditorProps<LinesDraft>["openStage"];
  available: EditorProps<LinesDraft>["available"];
  resolved: ResolvedModeDraft;
  revisionId: number;
  pending: boolean;
  reel: number;
  position: ReelStop | undefined;
  symbol: LinesSymbol;
}) {
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.reels;
  const fit = fitSession(draft);
  const searching =
    useStudioSelector(fit.state, (state) => state.kind === "running") ||
    useStudioSelector(fit.geneticState, (state) => state.kind === "running");
  const view = reelViewing(draft);
  const strip = value.strips[reel] ?? [];
  const count = countStops(strip, symbol.id);
  const totalWeight = value.symbols
    .filter(({ enabled }) => enabled)
    .reduce((sum, item) => sum + item.weight.value, 0);
  const weightTarget =
    totalWeight > 0 && symbol.enabled
      ? ((100 * symbol.weight.value) / totalWeight).toFixed(1)
      : "0.0";
  const actualShare =
    strip.length > 0 ? ((100 * count) / strip.length).toFixed(2) : "0.00";
  const eachStopShare =
    strip.length > 0 ? (100 / strip.length).toFixed(2) : "0.00";
  const hasSymbolOnBank = value.strips.some((item) => item.includes(symbol.id));
  const locked = position ? isLocked(value, position) : false;
  const rules = reelConstraints(value, reel);
  const countLocked = rules.counts.some(
    ({ symbolId }) => symbolId === symbol.id,
  );
  const support = geneticGeneSupport(draft.revision.get().value);
  const showFit =
    !resolved.isChild && available.includes("optimize") && support.reelCounts;
  const fitBlocked = support.blockedReason;
  const scope = { kind: "reel", reel } as const;
  const fitExcluded = fitCountScope(value, scope).excluded.length > 0;

  function arm(action: StopEdit) {
    if (readOnly || !position || draft.pending.get()) return;
    view.tool.set({ action, from: position, revision: revisionId });
  }

  return (
    <>
      <div className="studio-preview-line">
        <div className="studio-reel-key">
          <SymbolGlyph symbol={symbol} />
          <div>
            <h3>{symbol.name}</h3>
            <small>
              {symbol.tier} · {symbol.enabled ? "Enabled" : "Disabled"}
              {position
                ? ` · Stop ${position.stop + 1}${locked ? " · Locked" : ""}`
                : ""}
            </small>
          </div>
        </div>
      </div>
      <div className="studio-preview-line">
        <dl
          className="studio-reel-stats"
          aria-label={`${symbol.name} stops per reel`}
        >
          <div className="studio-reel-stat">
            <dt>Stops</dt>
            <dd>
              {count} / {strip.length}
            </dd>
          </div>
          <div className="studio-reel-stat">
            <dt>Actual share</dt>
            <dd>{actualShare}%</dd>
          </div>
          <div className="studio-reel-stat">
            <dt>Weight target</dt>
            <dd>{weightTarget}%</dd>
          </div>
        </dl>
        <p className="studio-symbol-note">
          {count === 0 ? "Absent from this reel. " : ""}
          Each stop represents {eachStopShare}%.
        </p>
      </div>
      <div className="studio-reel-primary-actions">
        {hasSymbolOnBank && (
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            disabled={pending}
            onClick={() => {
              if (draft.pending.get()) return;
              view.tool.set(null);
              const next = findOnReel(draft, symbol.id);
              if (next) inspect(next);
            }}
          >
            Next {symbol.name}
          </button>
        )}
        {position && (
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            disabled={readOnly || pending || locked}
            onClick={() => arm("swap")}
          >
            Swap this stop
          </button>
        )}
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            view.tool.set(null);
            draft.select({ kind: "symbol", id: symbol.id });
            gameView(draft).set("Symbols");
          }}
        >
          Edit distribution
        </button>
      </div>
      {position && (
        <div className="studio-preview-line">
          <div className="studio-reel-secondary-actions">
            <button
              type="button"
              className="studio-preview-outline"
              disabled={readOnly || pending || locked}
              onClick={() => arm("move")}
            >
              Move this stop
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={readOnly || pending}
              onClick={() => arm("copy")}
            >
              Copy this stop
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={readOnly || pending}
              onClick={() => {
                if (readOnly || draft.pending.get()) return;
                view.tool.set(null);
                draft.edit(
                  modeEditLabel(
                    draft.revision.get().value,
                    resolved.modeId,
                    locked ? "Unlock reel stop" : "Lock reel stop",
                  ),
                  (current) =>
                    editModeSection(
                      current,
                      resolved.modeId,
                      "reels",
                      (modeDraft) => toggleStopLock(modeDraft, position),
                    ),
                );
              }}
            >
              {locked ? "Unlock stop" : "Lock stop"}
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={readOnly || pending}
              onClick={() => {
                if (readOnly || draft.pending.get()) return;
                draft.edit(
                  modeEditLabel(
                    draft.revision.get().value,
                    resolved.modeId,
                    countLocked ? "Unlock symbol count" : "Lock symbol count",
                  ),
                  (current) =>
                    editModeSection(
                      current,
                      resolved.modeId,
                      "reels",
                      (modeDraft) =>
                        setReelConstraints(modeDraft, {
                          ...rules,
                          counts: countLocked
                            ? rules.counts.filter(
                                ({ symbolId }) => symbolId !== symbol.id,
                              )
                            : [...rules.counts, { symbolId: symbol.id, count }],
                        }),
                    ),
                );
              }}
            >
              {countLocked ? "Unlock count" : "Lock count"}
            </button>
            {showFit && (
              <button
                type="button"
                className="studio-preview-outline"
                disabled={
                  pending || Boolean(fitBlocked) || (fitExcluded && !searching)
                }
                onClick={() => {
                  if (!searching) {
                    fit.openGeneticScope({
                      awards: false,
                      reelCounts: true,
                      baseWeights: false,
                      featureWeights: false,
                      stripArrangement: false,
                      reel,
                    });
                  }
                  openStage("optimize");
                }}
              >
                {searching ? "View active search" : "Fit this reel"}
              </button>
            )}
            {showFit && !searching && (
              <button
                type="button"
                className="studio-preview-outline"
                disabled={pending || Boolean(fitBlocked)}
                onClick={() => {
                  fit.openGeneticScope({
                    awards: false,
                    reelCounts: false,
                    baseWeights: false,
                    featureWeights: false,
                    stripArrangement: true,
                    reel,
                  });
                  openStage("optimize");
                }}
              >
                Fit arrangement
              </button>
            )}
          </div>
          {showFit && fitBlocked && (
            <p className="studio-symbol-note">{fitBlocked}</p>
          )}
          {showFit && !fitBlocked && fitExcluded && (
            <p className="studio-symbol-note">
              This reel has applied arrangement limits. {fitArrangementHelp}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function ReelsStageInspector(
  props: EditorProps<LinesDraft> & {
    resolved: ResolvedModeDraft;
    reel: number;
    position: ReelStop | undefined;
    settingUpIndependent: boolean;
    onChangeSource: (source: string) => void;
  },
) {
  const {
    draft,
    inspect,
    openStage,
    available,
    resolved,
    reel,
    position,
    settingUpIndependent,
    onChangeSource,
  } = props;
  const { id, value: rootValue } = useStudioValue(draft.revision);
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.reels;
  const pending = useStudioValue(draft.pending);
  const selection = useStudioValue(draft.selection);
  const [notice, setNotice] = useState<{
    reel: number;
    notice: Notice;
  }>();
  const source = value.source ?? "cyclic";
  const activeReel = position ? position.reel : reel;
  const strip = value.strips[activeReel] ?? [];
  const stopSymbolId = position
    ? value.strips[position.reel]?.[position.stop]
    : undefined;
  const selectedSymbolId =
    stopSymbolId ??
    (selection?.kind === "symbol" ? selection.id : undefined) ??
    value.symbols.find(({ enabled }) => enabled)?.id ??
    value.symbols[0]?.id;
  const symbol = value.symbols.find((item) => item.id === selectedSymbolId);
  const visibleNotice = notice?.reel === activeReel ? notice.notice : undefined;

  if (source === "independent" || settingUpIndependent) {
    return (
      <div className="studio-reel-inspector">
        <DrawSourceDisclosure
          source={source}
          disabled={readOnly || pending || settingUpIndependent}
          defaultOpen
          onChangeSource={onChangeSource}
        />
        <div className="studio-preview-line">
          <SymbolDetails {...props} />
        </div>
      </div>
    );
  }

  function rebuild(nextLength: number) {
    if (readOnly || draft.pending.get()) return;
    try {
      draft.edit(
        modeEditLabel(
          rootValue,
          resolved.modeId,
          `Rebuild reel ${activeReel + 1}`,
        ),
        (current) =>
          editModeSection(current, resolved.modeId, "reels", (modeDraft) => {
            const currentStrip = modeDraft.strips[activeReel];
            if (!currentStrip) return modeDraft;
            if (nextLength === currentStrip.length) {
              return regenerateReel(
                modeDraft,
                activeReel,
                reelWeightRows(modeDraft, activeReel),
              );
            }
            const fill =
              modeDraft.symbols.find(({ enabled }) => enabled)?.id ?? "";
            const resized = resizeReels(
              modeDraft,
              new Map([[activeReel, nextLength]]),
              fill,
            );
            return regenerateReel(
              resized,
              activeReel,
              reelWeightRows(resized, activeReel),
            );
          }),
      );
      setNotice({
        reel: activeReel,
        notice: {
          kind: "ok",
          message: `Rebuilt reel ${activeReel + 1} from weights.`,
        },
      });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setNotice({
        reel: activeReel,
        notice: { kind: "error", message: error.message },
      });
    }
  }

  return (
    <div className="studio-reel-inspector">
      <h2>Reel {activeReel + 1}</h2>
      <RebuildReelForm
        key={`${resolved.modeId}:${id}:${activeReel}:${strip.length}`}
        length={strip.length}
        pending={readOnly || pending}
        onRebuild={rebuild}
      />
      <p className="studio-symbol-note">
        {readOnly
          ? `Inherited from Base game. Override ${resolved.modeLabel} reels to edit.`
          : "Replaces this strip using symbol weights. Other reels stay intact."}
      </p>
      {visibleNotice && (
        <p
          className={
            visibleNotice.kind === "error"
              ? "studio-reel-notice-error"
              : "studio-reel-notice"
          }
          role={visibleNotice.kind === "error" ? "alert" : "status"}
        >
          {visibleNotice.message}
        </p>
      )}
      {symbol && (
        <ReelSymbolSummary
          draft={draft}
          inspect={inspect}
          openStage={openStage}
          available={available}
          resolved={resolved}
          revisionId={id}
          pending={pending}
          reel={activeReel}
          position={position}
          symbol={symbol}
        />
      )}
      <div className="studio-reel-disclosures">
        <DrawSourceDisclosure
          source={source}
          disabled={readOnly || pending}
          onChangeSource={onChangeSource}
        />
        <ReelLengthControls
          draft={draft}
          value={value}
          modeId={resolved.modeId}
          readOnly={readOnly}
          reel={activeReel}
          pending={pending}
          revision={id}
        />
        <details className="studio-reel-lengths">
          <summary>Weights and arrangement</summary>
          <ReelFrequencyControls
            key={`${resolved.modeId}:${id}:${activeReel}`}
            draft={draft}
            value={value}
            modeId={resolved.modeId}
            readOnly={readOnly}
            pending={pending}
            reel={activeReel}
          />
        </details>
      </div>
    </div>
  );
}

export function ReelInspector(
  props: EditorProps<LinesDraft> & { position: ReelStop },
) {
  const { draft, inspect, openStage, available, position } = props;
  const view = useStudioValue(gameView(draft));
  const { id, value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  );
  const value = resolved.draft;
  const pending = useStudioValue(draft.pending);
  const symbolId = value.strips[position.reel]?.[position.stop];
  const symbol = value.symbols.find((item) => item.id === symbolId);
  if (view === "Reels" || !symbol) return null;

  return (
    <div className="studio-reel-inspector">
      <ReelSymbolSummary
        draft={draft}
        inspect={inspect}
        openStage={openStage}
        available={available}
        resolved={resolved}
        revisionId={id}
        pending={pending}
        reel={position.reel}
        position={position}
        symbol={symbol}
      />
    </div>
  );
}

export function useSelectedStop(draft: EditorProps<LinesDraft>["draft"]) {
  const selection = useStudioValue(draft.selection);
  const { value } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const active = resolveModeDraft(
    value,
    effectiveModeId(value, storedMode),
  ).draft;
  return selectedStop(active, selection);
}
