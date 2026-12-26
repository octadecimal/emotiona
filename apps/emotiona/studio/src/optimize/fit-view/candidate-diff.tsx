import { Button } from "@slotbench/ui/button";
import { useState } from "react";
import { SymbolGlyph } from "../../stage-kit/symbol-glyph";
import { multiplier } from "../../model/live-mix-display";
import type { GeneticCandidateEdits } from "../../fit/fit-candidate";
import {
  featureIndependentWeights,
  modeLabel,
  resolveModeDraft,
} from "../../model/mode-overrides";
import type { FitCandidate } from "../../fit/fit-service";
import type { FitSettings } from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { countStops } from "../../model/reel-constraints";
import { cellWeightRows } from "../../model/reel-source";
import { activeWagerMode, formatWagerMultiple } from "../../model/wager-modes";
import { symbolName } from "./policy";

export function CandidateDiffList({
  original,
  preview,
  geneticEdits,
  latticeCandidate,
  latticeVariants,
}: {
  original: LinesDraft;
  preview: LinesDraft | undefined;
  geneticEdits?: GeneticCandidateEdits | undefined;
  latticeCandidate?: FitCandidate | undefined;
  latticeVariants?: FitSettings["variants"] | undefined;
}) {
  const [showAll, setShowAll] = useState(false);
  const rows: {
    key: string;
    symbolId?: string;
    kind: "aw" | "rl" | "wt";
    /** Stable id the row is grouped by, and the heading shown for it. */
    groupId: string;
    group: string;
    label: string;
    before: string;
    after: string;
  }[] = [];

  if (geneticEdits) {
    const activeWager = activeWagerMode(original);
    const baseView =
      activeWager?.kind === "ante-bet"
        ? resolveModeDraft(original, activeWager.id).draft
        : original;
    if (geneticEdits.wagerCost !== undefined && activeWager) {
      rows.push({
        key: "wc:cost",
        kind: "wt",
        groupId: "cost",
        group: "Cost",
        label: `${activeWager.label} cost`,
        before: formatWagerMultiple(activeWager.cost),
        after: formatWagerMultiple(geneticEdits.wagerCost),
      });
    }
    for (const a of geneticEdits.awards) {
      const before =
        baseView.awards.find(
          (entry) => entry.symbolId === a.symbolId && entry.count === a.count,
        )?.multiplier ?? "—";
      rows.push({
        key: `aw:${a.symbolId}:${a.count}`,
        symbolId: a.symbolId,
        kind: "aw",
        groupId: "awards",
        group: "Awards",
        label: `${symbolName(original, a.symbolId)} · ${a.count} matches`,
        before: `${before}×`,
        after: `${multiplier(BigInt(a.amount))}`,
      });
    }
    for (const c of geneticEdits.counts) {
      rows.push({
        key: `rl:${c.reel}:${c.symbolId}`,
        symbolId: c.symbolId,
        kind: "rl",
        groupId: "reels",
        group: "Reels",
        label: `Reel ${c.reel + 1} · ${symbolName(original, c.symbolId)}`,
        before: `${countStops(baseView.strips[c.reel] ?? [], c.symbolId)} stops`,
        after: `${c.count} stops`,
      });
    }
    for (const w of geneticEdits.baseWeights) {
      const before = cellWeightRows(baseView)?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `bw:${w.symbolId}`,
        symbolId: w.symbolId,
        kind: "wt",
        groupId: "base-weights",
        group: "Base weights",
        label: `Base ${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const w of geneticEdits.featureWeights) {
      const before = featureIndependentWeights(original)?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `wt:${w.symbolId}`,
        symbolId: w.symbolId,
        kind: "wt",
        groupId: "free-spins-weights",
        group: "Free Spins weights",
        label: `${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const s of geneticEdits.stripArrangements) {
      const oldLen = baseView.strips[s.reel]?.length ?? 0;
      rows.push({
        key: `ar:${s.reel}`,
        kind: "rl",
        groupId: "reels",
        group: "Reels",
        label: `R${s.reel + 1} strip`,
        before: `${oldLen}st`,
        after: `${s.patch.length}st (${s.patch.stops.length} Δ)`,
      });
    }
    for (const r of geneticEdits.ruleAwards ?? []) {
      const beforeAmt = baseView.winRules?.rules
        .find((rule) => rule.id === r.ruleId)
        ?.awards.find((award) => award.count === r.count)?.amount;
      rows.push({
        key: `ra:${r.ruleId}:${r.count}`,
        kind: "aw",
        groupId: "rule-awards",
        group: "Rule",
        label: `${r.ruleId} · ${r.count} matches`,
        before: beforeAmt ? multiplier(BigInt(beforeAmt)) : "—",
        after: multiplier(BigInt(r.amount)),
      });
    }
    for (const w of geneticEdits.gridRefillWeights ?? []) {
      const before = original.gridEffects?.refill?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `gr:${w.symbolId}`,
        symbolId: w.symbolId,
        kind: "wt",
        groupId: "refill-weights",
        group: "Refill",
        label: `Refill ${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const w of geneticEdits.gridCollectWeights ?? []) {
      const action = original.gridEffects?.actions.find(
        (entry) => entry.id === w.actionId && entry.kind === "collect",
      );
      const before =
        action?.kind === "collect"
          ? action.values?.find(([amt]) => amt === w.amount)?.[1]
          : undefined;
      rows.push({
        key: `gc:${w.actionId}:${w.amount}`,
        kind: "wt",
        groupId: "coin-weights",
        group: "Coin",
        label: `${w.actionId} · ${multiplier(BigInt(w.amount))}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    if (geneticEdits.freeSpinsRules && original.freeSpins) {
      const fs = original.freeSpins;
      const fsEdits = geneticEdits.freeSpinsRules;
      if (fsEdits.initialSpins !== undefined) {
        rows.push({
          key: "fs:initialSpins",
          kind: "wt",
          groupId: "free-spins-rules",
          group: "Free Spins rules",
          label: "Initial spins",
          before: `${fs.initialSpins}`,
          after: `${fsEdits.initialSpins}`,
        });
      }
      if (fsEdits.retriggerSpins !== undefined) {
        rows.push({
          key: "fs:retriggerSpins",
          kind: "wt",
          groupId: "free-spins-rules",
          group: "Free Spins rules",
          label: "Retrigger spins",
          before: `${fs.retriggerSpins}`,
          after: `${fsEdits.retriggerSpins}`,
        });
      }
      if (fsEdits.initialMultiplier !== undefined) {
        rows.push({
          key: "fs:initialMultiplier",
          kind: "wt",
          groupId: "free-spins-rules",
          group: "Free Spins rules",
          label: "Start multiplier",
          before: `${fs.initialMultiplier}×`,
          after: `${fsEdits.initialMultiplier}×`,
        });
      }
      if (fsEdits.multiplierIncrement !== undefined) {
        rows.push({
          key: "fs:multiplierIncrement",
          kind: "wt",
          groupId: "free-spins-rules",
          group: "Free Spins rules",
          label: "Multiplier step",
          before: `+${fs.multiplierIncrement}×`,
          after: `+${fsEdits.multiplierIncrement}×`,
        });
      }
    }
    if (geneticEdits.modes) {
      for (const [modeId, me] of Object.entries(geneticEdits.modes)) {
        const modeDraft = resolveModeDraft(original, modeId).draft;
        const labelPrefix =
          modeId === "free-spins"
            ? "Free Spins"
            : modeId === "hold-spin"
              ? "Hold & Spin"
              : modeLabel(original, modeId);
        for (const a of me.awards ?? []) {
          const before =
            modeDraft.awards.find(
              (entry) =>
                entry.symbolId === a.symbolId && entry.count === a.count,
            )?.multiplier ?? "—";
          rows.push({
            key: `m:${modeId}:aw:${a.symbolId}:${a.count}`,
            symbolId: a.symbolId,
            kind: "aw",
            groupId: `mode:${modeId}:awards`,
            group: `${labelPrefix} awards`,
            label: `${symbolName(original, a.symbolId)} · ${a.count} matches`,
            before: `${before}×`,
            after: `${multiplier(BigInt(a.amount))}`,
          });
        }
        for (const c of me.counts ?? []) {
          rows.push({
            key: `m:${modeId}:rl:${c.reel}:${c.symbolId}`,
            symbolId: c.symbolId,
            kind: "rl",
            groupId: `mode:${modeId}:reels`,
            group: `${labelPrefix} reels`,
            label: `Reel ${c.reel + 1} · ${symbolName(original, c.symbolId)}`,
            before: `${countStops(modeDraft.strips[c.reel] ?? [], c.symbolId)} stops`,
            after: `${c.count} stops`,
          });
        }
        for (const w of me.weights ?? []) {
          const before = cellWeightRows(modeDraft)?.find(
            ([id]) => id === w.symbolId,
          )?.[1];
          rows.push({
            key: `m:${modeId}:wt:${w.symbolId}`,
            symbolId: w.symbolId,
            kind: "wt",
            groupId: `mode:${modeId}:weights`,
            group: `${labelPrefix} weights`,
            label: `${symbolName(original, w.symbolId)}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        for (const s of me.stripArrangements ?? []) {
          const oldLen = modeDraft.strips[s.reel]?.length ?? 0;
          rows.push({
            key: `m:${modeId}:ar:${s.reel}`,
            kind: "rl",
            groupId: `mode:${modeId}:strips`,
            group: `${labelPrefix} strips`,
            label: `R${s.reel + 1} strip`,
            before: `${oldLen}st`,
            after: `${s.patch.length}st (${s.patch.stops.length} Δ)`,
          });
        }
        for (const w of me.gridRefillWeights ?? []) {
          const before = modeDraft.gridEffects?.refill?.find(
            ([id]) => id === w.symbolId,
          )?.[1];
          rows.push({
            key: `m:${modeId}:gr:${w.symbolId}`,
            symbolId: w.symbolId,
            kind: "wt",
            groupId: `mode:${modeId}:refill-weights`,
            group: `${labelPrefix} refill weights`,
            label: `${symbolName(original, w.symbolId)}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        for (const w of me.gridCoinWeights ?? []) {
          const action = modeDraft.gridEffects?.actions.find(
            (entry) =>
              entry.id === w.actionId &&
              (entry.kind === "collect" || entry.kind === "lock"),
          );
          const before =
            action && (action.kind === "collect" || action.kind === "lock")
              ? action.values?.find(([amt]) => amt === w.amount)?.[1]
              : undefined;
          rows.push({
            key: `m:${modeId}:gc:${w.actionId}:${w.amount}`,
            kind: "wt",
            groupId: `mode:${modeId}:coin-weights`,
            group: `${labelPrefix} coin weights`,
            label: `${w.actionId} · ${multiplier(BigInt(w.amount))}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        if (
          me.freeSpinsRules &&
          original.freeSpins &&
          original.freeSpins.modeId === modeId
        ) {
          const fs = original.freeSpins;
          const mfs = me.freeSpinsRules;
          if (mfs.initialSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:initialSpins`,
              kind: "wt",
              groupId: "free-spins-rules",
              group: "Free Spins rules",
              label: "Initial spins",
              before: `${fs.initialSpins}`,
              after: `${mfs.initialSpins}`,
            });
          }
          if (mfs.retriggerSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:retriggerSpins`,
              kind: "wt",
              groupId: "free-spins-rules",
              group: "Free Spins rules",
              label: "Retrigger spins",
              before: `${fs.retriggerSpins}`,
              after: `${mfs.retriggerSpins}`,
            });
          }
          if (mfs.initialMultiplier !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:initialMultiplier`,
              kind: "wt",
              groupId: "free-spins-rules",
              group: "Free Spins rules",
              label: "Start multiplier",
              before: `${fs.initialMultiplier}×`,
              after: `${mfs.initialMultiplier}×`,
            });
          }
          if (mfs.multiplierIncrement !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:multiplierIncrement`,
              kind: "wt",
              groupId: "free-spins-rules",
              group: "Free Spins rules",
              label: "Multiplier step",
              before: `+${fs.multiplierIncrement}×`,
              after: `+${mfs.multiplierIncrement}×`,
            });
          }
        }
        if (
          me.holdSpinRules &&
          original.holdSpin &&
          original.holdSpin.modeId === modeId
        ) {
          const hs = original.holdSpin;
          const mhs = me.holdSpinRules;
          if (mhs.initialSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:initialSpins`,
              kind: "wt",
              groupId: "hold-spin-rules",
              group: "Hold & Spin rules",
              label: "Respin count",
              before: `${hs.initialSpins}`,
              after: `${mhs.initialSpins}`,
            });
          }
          if (mhs.fullGridBonus !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:fullGridBonus`,
              kind: "wt",
              groupId: "hold-spin-rules",
              group: "Hold & Spin rules",
              label: "Full-grid bonus",
              before: hs.fullGridBonus
                ? multiplier(BigInt(hs.fullGridBonus))
                : "—",
              after: multiplier(BigInt(mhs.fullGridBonus)),
            });
          }
          if (mhs.initialMultiplier !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:initialMultiplier`,
              kind: "wt",
              groupId: "hold-spin-rules",
              group: "Hold & Spin rules",
              label: "Start multiplier",
              before: `${hs.initialMultiplier}×`,
              after: `${mhs.initialMultiplier}×`,
            });
          }
          if (mhs.multiplierIncrement !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:multiplierIncrement`,
              kind: "wt",
              groupId: "hold-spin-rules",
              group: "Hold & Spin rules",
              label: "Multiplier step",
              before: `+${hs.multiplierIncrement}×`,
              after: `+${mhs.multiplierIncrement}×`,
            });
          }
        }
      }
    }
  } else if (latticeCandidate) {
    if (latticeVariants?.kind === "weights" && preview) {
      const before = latticeVariants.weights.find(
        ([id]) => id === latticeVariants.symbolId,
      )?.[1];
      const after = (
        latticeVariants.feature
          ? featureIndependentWeights(preview)
          : cellWeightRows(preview)
      )?.find(([id]) => id === latticeVariants.symbolId)?.[1];
      rows.push({
        key: `lw:${latticeVariants.symbolId}`,
        symbolId: latticeVariants.symbolId,
        kind: "wt",
        groupId: latticeVariants.feature
          ? "free-spins-weights"
          : "base-weights",
        group: latticeVariants.feature ? "Free Spins weights" : "Base weights",
        label: `${symbolName(original, latticeVariants.symbolId)} · ${latticeVariants.feature ? "Free Spins" : "Base game"} cell weight`,
        before: `${before ?? "—"}`,
        after: `${after ?? "—"}`,
      });
    }
    for (const a of latticeCandidate.edits.awards) {
      const before =
        original.awards.find(
          (entry) => entry.symbolId === a.symbolId && entry.count === a.count,
        )?.multiplier ?? "—";
      rows.push({
        key: `law:${a.symbolId}:${a.count}`,
        symbolId: a.symbolId,
        kind: "aw",
        groupId: "awards",
        group: "Awards",
        label: `${symbolName(original, a.symbolId)} · ${a.count} matches`,
        before: `${before}×`,
        after: `${multiplier(BigInt(a.amount))}`,
      });
    }
    for (const c of latticeCandidate.edits.counts) {
      rows.push({
        key: `lrl:${c.reel}:${c.symbolId}`,
        symbolId: c.symbolId,
        kind: "rl",
        groupId: "reels",
        group: "Reels",
        label: `Reel ${c.reel + 1} · ${symbolName(original, c.symbolId)}`,
        before: `${countStops(original.strips[c.reel] ?? [], c.symbolId)}`,
        after: `${c.count} stops`,
      });
    }
  }

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const entries = groups.get(row.groupId) ?? [];
    entries.push(row);
    groups.set(row.groupId, entries);
  }
  // Keep every changed layer represented in a long comparison.
  const limit = Math.max(7, groups.size);
  const visible = new Set([...groups.values()].map((entries) => entries[0]));
  for (const row of rows) if (showAll || visible.size < limit) visible.add(row);
  return (
    <>
      <div className="opt-diff-list">
        {[...groups].map(([groupId, entries]) => (
          <div key={groupId}>
            <h3 className="ui-eyebrow">{entries[0]?.group}</h3>
            {entries
              .filter((row) => visible.has(row))
              .map((row) => {
                const symbol = original.symbols.find(
                  (item) => item.id === row.symbolId,
                );
                return (
                  <div key={row.key} className="opt-diff-row">
                    {symbol && (
                      <span className="opt-symbol" aria-hidden="true">
                        <SymbolGlyph symbol={symbol} />
                      </span>
                    )}
                    <span className="opt-dl">
                      <span className="sr-only">{row.group} </span>
                      <span>{row.label}</span>
                    </span>
                    <span className="opt-dr">
                      <span>{row.before}</span> → <b>{row.after}</b>
                    </span>
                  </div>
                );
              })}
          </div>
        ))}
        {!rows.length && (
          <p className="opt-fine">No parameter changes from baseline.</p>
        )}
        {rows.length > limit && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll
              ? "Show fewer edits"
              : "Show all " + rows.length + " edits"}
          </Button>
        )}
        <p className="ui-label">
          Showing {visible.size} of {rows.length}. Locked values and tied awards
          were kept.
        </p>
        <p className="opt-apply-note">
          Applying edits the draft in one step. One Undo restores it.
        </p>
      </div>
      {preview &&
        preview.strips.map((strip, reel) => {
          const old = original.strips[reel] ?? [];
          const changed = Array.from(
            { length: Math.max(old.length, strip.length) },
            (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
          ).filter(({ before, symbol }) => before !== symbol);
          if (changed.length === 0) return null;
          return (
            <details key={reel} className="opt-strip-details">
              <summary>
                Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                {changed.length === 1 ? "stop" : "stops"} changed
                {old.length !== strip.length &&
                  ` · ${old.length} → ${strip.length} stops`}
              </summary>
              <ul>
                {changed.map(({ stop, before, symbol }) => (
                  <li key={stop}>
                    Stop {stop + 1} ·{" "}
                    {before ? symbolName(original, before) : "Empty"} →{" "}
                    {symbol ? symbolName(original, symbol) : "Removed"}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      {preview?.modeOverrides &&
        Object.entries(preview.modeOverrides).flatMap(([modeId, ov]) => {
          const nextStrips = ov.reels?.strips;
          if (!nextStrips || ov.reels?.source !== "cyclic") return [];
          const oldStrips = resolveModeDraft(original, modeId).draft.strips;
          const label = modeLabel(original, modeId);
          return nextStrips.map((strip, reel) => {
            const old = oldStrips[reel] ?? [];
            const changed = Array.from(
              { length: Math.max(old.length, strip.length) },
              (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
            ).filter(({ before, symbol }) => before !== symbol);
            if (changed.length === 0) return null;
            return (
              <details
                key={`mode:${modeId}:${reel}`}
                className="opt-strip-details"
              >
                <summary>
                  {label} · Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                  {changed.length === 1 ? "stop" : "stops"} changed
                  {old.length !== strip.length &&
                    ` · ${old.length} → ${strip.length} stops`}
                </summary>
                <ul>
                  {changed.map(({ stop, before, symbol }) => (
                    <li key={stop}>
                      Stop {stop + 1} ·{" "}
                      {before ? symbolName(original, before) : "Empty"} →{" "}
                      {symbol ? symbolName(original, symbol) : "Removed"}
                    </li>
                  ))}
                </ul>
              </details>
            );
          });
        })}
    </>
  );
}
