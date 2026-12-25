import type { LinesSymbol } from "../model/lines-draft";
import { memo, useMemo, useState } from "react";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { dispositionLabel } from "../round-contract/win-rules";
import { useDisplayFormatters } from "../preferences/format";
import {
  eventTitle,
  formatReturnOnCost,
  projectFrame,
} from "../round-player/frame";
import type { PlaybackEvent } from "../round-player/source";
import { formatWagerModeName } from "../model/wager-modes";
import {
  formatWagerModeTitleWith,
  wagerMicros,
  type PayoutFormatter,
} from "./choreography";
import {
  roundWagerMicros,
  roundWagerMode,
  type PlaytestRound,
  type PlaytestSource,
} from "./client";
import { formatAllocationPercent } from "./session";
import { sourceHudLabel } from "./source-model";

export interface SpinInspectorProps {
  readonly round: PlaytestRound;
  readonly symbols: readonly LinesSymbol[];
  readonly source: PlaytestSource;
  readonly onBackToSession: () => void;
}

function summarizeEventDetail(
  event: PlaybackEvent,
  fmt: PayoutFormatter,
): string {
  const { payload } = event;
  switch (payload.kind) {
    case "round-started": {
      const dims =
        "dimensions" in payload && payload.dimensions
          ? `${payload.dimensions.reels}×${payload.dimensions.rows} · `
          : "";
      const wagerMode = "wagerMode" in payload ? payload.wagerMode : undefined;
      const wagerText = wagerMode
        ? `${fmt(BigInt(wagerMode.cost))} wager (${formatWagerModeName(wagerMode)})`
        : `${fmt(wagerMicros)} wager`;
      return `${dims}${wagerText} · seeded-v1 trace`;
    }
    case "spin-started":
      return `Mode ${event.modePath.join(" › ")}`;
    case "drawn":
      return `Value ${payload.value} (0–${payload.bound - 1})${payload.rejected > 0 ? ` · ${payload.rejected} rejected` : ""}`;
    case "grid-revealed": {
      const dims = `${payload.columns.length}×${payload.columns[0]?.length ?? 3}`;
      const sticky =
        "heldCells" in payload && payload.heldCells
          ? payload.heldCells.filter((c) => c.scope === "feature").length
          : 0;
      const lockedCount =
        "lockedValues" in payload && payload.lockedValues
          ? payload.lockedValues.length
          : 0;
      const holdNote =
        lockedCount > 0
          ? ` · ${lockedCount} locked ${lockedCount === 1 ? "coin" : "coins"}`
          : sticky > 0
            ? ` · ${sticky} sticky`
            : "";
      return `${dims} stops [${payload.stops.join(", ")}]${holdNote}`;
    }
    case "cells-revealed": {
      const dims = `${payload.columns.length}×${payload.columns[0]?.length ?? 3}`;
      const sticky =
        "heldCells" in payload && payload.heldCells
          ? payload.heldCells.filter((c) => c.scope === "feature").length
          : 0;
      const lockedCount =
        "lockedValues" in payload && payload.lockedValues
          ? payload.lockedValues.length
          : 0;
      const holdNote =
        lockedCount > 0
          ? ` · ${lockedCount} locked ${lockedCount === 1 ? "coin" : "coins"}`
          : sticky > 0
            ? ` · ${sticky} sticky`
            : "";
      return `${dims} independent cells revealed${holdNote}`;
    }
    case "grid-transformed": {
      const parts: string[] = [];
      if (
        (payload.operation === "carry-lock" || payload.operation === "lock") &&
        payload.lockedValues &&
        payload.lockedValues.length > 0
      ) {
        const sum = payload.lockedValues.reduce(
          (acc, [, amt]) => acc + amt,
          0n,
        );
        parts.push(
          payload.operation === "carry-lock"
            ? `${payload.lockedValues.length} trigger ${payload.lockedValues.length === 1 ? "coin" : "coins"} carried (${fmt(sum)})`
            : `${payload.lockedValues.length} locked ${payload.lockedValues.length === 1 ? "coin" : "coins"} (${fmt(sum)})`,
        );
      } else {
        if (payload.positions.length > 0) {
          parts.push(`${payload.positions.length} changed`);
        }
        if (payload.heldCells !== undefined) {
          const featureCount = payload.heldCells.filter(
            (c) => c.scope === "feature",
          ).length;
          const spinCount = payload.heldCells.length - featureCount;
          if (featureCount > 0) parts.push(`${featureCount} sticky (feature)`);
          if (spinCount > 0) parts.push(`${spinCount} held (spin)`);
        } else if (payload.held.length > 0) {
          parts.push(`${payload.held.length} held`);
        }
      }
      if (payload.collected > 0n) {
        parts.push(`+${fmt(payload.collected)} collected`);
      }
      return parts.join(" · ") || `Action ${payload.action}`;
    }
    case "variable-set": {
      const val =
        payload.value.type === "amount"
          ? fmt(payload.value.value)
          : String(payload.value.value);
      return `${payload.scope} · ${payload.id} = ${val}`;
    }
    case "win-rules-evaluated": {
      const accepted = payload.candidates.filter(
        (candidate) => candidate.disposition === "accepted",
      );
      if (accepted.length === 0) {
        return `${payload.candidates.length} candidates · 0 accepted`;
      }
      const preview = accepted
        .slice(0, 2)
        .map((c) => {
          const waysText =
            "ways" in c && c.ways && c.ways > 1 ? `${c.ways} ways ` : "";
          return `${c.lineId ?? c.ruleId} (${waysText}${c.symbolId})`;
        })
        .join(", ");
      return accepted.length > 2
        ? `${preview} +${accepted.length - 2} more`
        : preview;
    }
    case "wins-evaluated":
      return payload.wins.length === 0
        ? "0 accepted wins"
        : payload.wins.map((w) => `${w.lineId} ${fmt(w.amount)}`).join(", ");
    case "award-applied": {
      const awardId = "id" in payload ? payload.id : payload.lineId;
      const isCollection = awardId.endsWith(".collection");
      const isFullGrid = /^feat-\d+-full-grid$/u.test(awardId);
      const lockMatch = /^feat-\d+-lock-(\d+)-(\d+)$/u.exec(awardId);
      const sourcePrefix = isFullGrid
        ? "Full-grid bonus"
        : lockMatch
          ? `Deferred locked coin (${Number(lockMatch[1]) + 1},${Number(lockMatch[2]) + 1})`
          : isCollection
            ? "Collection"
            : null;
      if ("requested" in payload && payload.requested !== event.delta) {
        return `${sourcePrefix ? `${sourcePrefix} · ` : ""}Requested ${fmt(payload.requested)} · clipped to ${fmt(event.delta)}`;
      }
      return sourcePrefix
        ? `${sourcePrefix} credited`
        : "Credited to round total";
    }
    case "feature-entered":
      return `Entered ${event.modePath.join(" › ")}`;
    case "feature-exited":
      return `Exited ${event.modePath.join(" › ")}`;
    case "round-completed": {
      const reason =
        "reason" in payload && payload.reason === "hard-cap"
          ? " · Hard cap"
          : "";
      return `Total ${fmt(event.runningTotal)}${reason}`;
    }
  }
}

function eventItemTone(event: PlaybackEvent): "credit" | "feat" | "base" {
  const { payload } = event;
  if (
    payload.kind === "feature-entered" ||
    payload.kind === "feature-exited" ||
    (payload.kind === "variable-set" && payload.scope === "feature")
  ) {
    return "feat";
  }
  if (
    event.delta > 0n ||
    payload.kind === "award-applied" ||
    (payload.kind === "round-completed" && event.runningTotal > 0n)
  ) {
    return "credit";
  }
  return "base";
}

function eventDeltaText(
  event: PlaybackEvent,
  fmt: PayoutFormatter,
): string | null {
  if (event.delta > 0n) return `+${fmt(event.delta)}`;
  if (event.payload.kind === "round-completed" && event.runningTotal > 0n) {
    return fmt(event.runningTotal);
  }
  return null;
}

export const SpinInspector = memo(function SpinInspector({
  round,
  symbols,
  source,
  onBackToSession,
}: SpinInspectorProps) {
  const { formatPayout: fmt } = useDisplayFormatters();
  const events = round.playback.events;
  const lastIndex = Math.max(0, events.length - 1);

  const [selectionState, setSelectionState] = useState<{
    readonly roundRef: PlaytestRound;
    readonly cursor: number;
  }>({ roundRef: round, cursor: lastIndex });

  const cursor =
    selectionState.roundRef === round
      ? Math.min(selectionState.cursor, lastIndex)
      : lastIndex;

  const setCursor = (next: number) => {
    const clamped = Math.max(0, Math.min(lastIndex, next));
    setSelectionState({ roundRef: round, cursor: clamped });
  };

  const selectedEvent = events[cursor];
  const projected = useMemo(
    () => (selectedEvent ? projectFrame(round.playback, selectedEvent) : null),
    [round.playback, selectedEvent],
  );

  const provenanceBucket = round.poolOutcome
    ? `Pool #${round.poolOutcome.ordinal} (${fmt(round.poolOutcome.payout)}, p=${formatAllocationPercent(round.poolOutcome.bucketProbability)})`
    : "Natural draw";

  const activeScopes = useMemo(() => {
    if (!projected) return [];
    return Object.entries(projected.variables).filter(
      ([, entries]) => entries && entries.size > 0,
    );
  }, [projected]);

  const maxReturn = round.playback.maximumReturn;
  const roundCost = roundWagerMicros(round);
  const wagerMode = roundWagerMode(round);
  const netDelta = round.payout - roundCost;
  const showWagerBreakdown =
    wagerMode !== undefined || roundCost !== wagerMicros;

  return (
    <div
      className="pt-inspector-panel"
      role="region"
      aria-label={`Spin ${round.index + 1} event inspector`}
    >
      <div className="pt-bankroll-card pt-inspector-summary">
        <div className="pt-bk-stat">
          <small>Selected round</small>
          <strong>Spin #{round.index + 1}</strong>
        </div>
        <div className="pt-bk-stat">
          <small>Credited total</small>
          <strong className={round.payout > 0n ? "pos" : undefined}>
            {fmt(round.payout)}
          </strong>
        </div>
      </div>

      {showWagerBreakdown && (
        <div className="pt-bankroll-card pt-inspector-wager">
          <div className="pt-bk-stat">
            <small>{wagerMode ? formatWagerModeName(wagerMode) : "Cost"}</small>
            <strong>{fmt(roundCost)}</strong>
          </div>
          <div className="pt-bk-stat">
            <small>Net delta</small>
            <strong
              className={
                netDelta > 0n ? "pos" : netDelta < 0n ? "neg" : undefined
              }
            >
              {fmt(netDelta, { signed: true })}
            </strong>
          </div>
          <div className="pt-bk-stat">
            <small>Return on cost</small>
            <strong>{formatReturnOnCost(round.payout, roundCost)}</strong>
          </div>
        </div>
      )}

      <div className="pt-meta-chip pt-inspector-meta">
        <span>
          {wagerMode ? `${formatWagerModeTitleWith(wagerMode, fmt)} · ` : ""}
          {sourceHudLabel(source)} · Seed <code>{round.seedTag}</code> ·{" "}
          {provenanceBucket}
        </span>
      </div>

      {maxReturn && (
        <div className="pt-inspector-policy">
          <span>
            <strong>Policy:</strong>{" "}
            {maximumReturnLabels[maxReturn.policy.kind]}
          </span>
          <span>
            Raw {fmt(maxReturn.rawAward)} → Credited{" "}
            {fmt(maxReturn.creditedAward)} ·{" "}
            {maxReturn.poolEligible ? "Pool eligible" : "Excluded"}
          </span>
        </div>
      )}

      <ul className="pt-event-list" aria-label="Seeded round events">
        {events.map((event) => {
          const tone = eventItemTone(event);
          const delta = eventDeltaText(event, fmt);
          const isCurrent = event.sequence === cursor;
          return (
            <li key={event.sequence}>
              <button
                type="button"
                className={`pt-event-item${tone === "credit" ? " is-credit" : tone === "feat" ? " is-feat" : ""}`}
                aria-current={isCurrent ? "step" : undefined}
                onClick={() => setCursor(event.sequence)}
              >
                <div className="pt-event-body">
                  <strong>
                    {event.sequence + 1}. {eventTitle(event.payload)}
                  </strong>
                  <div className="pt-event-detail">
                    {summarizeEventDetail(event, fmt)}
                  </div>
                </div>
                {delta && <span className="pt-event-delta">{delta}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {selectedEvent && projected && (
        <div className="pt-inspector-detail" aria-label="Selected event state">
          <div className="pt-inspector-detail-head">
            <span>
              Event {cursor + 1} of {events.length} ·{" "}
              <strong>{selectedEvent.modePath.join(" › ")}</strong>
            </span>
            <div className="pt-inspector-step-btns">
              <button
                type="button"
                className="pt-mini-icon-btn"
                disabled={cursor === 0}
                onClick={() => setCursor(cursor - 1)}
              >
                Prev
              </button>
              <button
                type="button"
                className="pt-mini-icon-btn"
                disabled={cursor === lastIndex}
                onClick={() => setCursor(cursor + 1)}
              >
                Next
              </button>
            </div>
          </div>

          <div className="pt-inspector-stats">
            <span>
              Running total: <strong>{fmt(selectedEvent.runningTotal)}</strong>
            </span>
            {projected.grid && (
              <div>
                {projected.grid.columns.map((column, i) => (
                  <div key={i}>
                    Reel {i + 1} ·{" "}
                    {column
                      .map(
                        (id) =>
                          symbols.find((symbol) => symbol.id === id)?.name ??
                          id ??
                          "Empty",
                      )
                      .join(", ")}
                  </div>
                ))}
              </div>
            )}
            {projected.grid && "stops" in projected.grid && (
              <span>
                Stops: <code>{projected.grid.stops.join(", ")}</code>
              </span>
            )}
            {projected.lockedValues.size > 0 && (
              <span>
                Locked coins: <strong>{projected.lockedValues.size}</strong> (
                {fmt(
                  [...projected.lockedValues.values()].reduce(
                    (sum, amt) => sum + amt,
                    0n,
                  ),
                )}
                )
              </span>
            )}
            {projected.featureHeld.size > 0 &&
              projected.lockedValues.size === 0 && (
                <span>
                  Sticky (feature):{" "}
                  <strong>{projected.featureHeld.size}</strong>
                </span>
              )}
            {projected.spinHeld.size > 0 && (
              <span>
                Held (spin): <strong>{projected.spinHeld.size}</strong>
              </span>
            )}
          </div>

          {selectedEvent.payload.kind === "win-rules-evaluated" &&
            selectedEvent.payload.candidates.length > 0 && (
              <div className="pt-inspector-candidates">
                {selectedEvent.payload.candidates.map((candidate) => (
                  <span key={candidate.id} className="pt-inspector-var-chip">
                    {[
                      candidate.ruleId,
                      candidate.lineId,
                      candidate.symbolId,
                      "ways" in candidate &&
                      candidate.ways &&
                      candidate.ways > 1
                        ? `${candidate.ways} ways`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}{" "}
                    {fmt(candidate.amount)} (
                    {candidate.disposition === "accepted"
                      ? "Accepted"
                      : dispositionLabel[candidate.disposition]}
                    )
                  </span>
                ))}
              </div>
            )}

          {activeScopes.length > 0 && (
            <div className="pt-inspector-vars">
              {activeScopes.map(([scope, entries]) =>
                entries ? (
                  <div key={scope} className="pt-inspector-scope">
                    <span className="pt-inspector-scope-label">
                      {scope} state
                    </span>
                    <div className="pt-inspector-var-list">
                      {[...entries].map(([id, variable]) => (
                        <span key={id} className="pt-inspector-var-chip">
                          {id}:{" "}
                          <strong>
                            {variable.type === "amount"
                              ? fmt(variable.value)
                              : String(variable.value)}
                          </strong>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="pt-mini-icon-btn pt-inspector-back"
        onClick={onBackToSession}
      >
        ← Back to live session
      </button>
    </div>
  );
});
