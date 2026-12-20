import { useMemo } from "react";
import { multiplier } from "../../model/live-mix-display";
import { fitCountScope, plannedExactPayouts } from "../../fit/fit-settings";
import type { FitScope } from "../../fit/fit-settings";
import { distributionSymbols } from "../../fit/fit-variants";
import type { LinesDraft } from "../../model/lines-draft";
import { symbolName } from "./policy";

export function LatticeScopeControls({
  draft,
  scope,
  disabled,
  onScope,
}: {
  draft: LinesDraft;
  scope: FitScope;
  disabled: boolean;
  onScope: (next: FitScope) => void;
}) {
  const baseSymbols = useMemo(() => distributionSymbols(draft, false), [draft]);
  const featureSymbols = useMemo(
    () => distributionSymbols(draft, true),
    [draft],
  );
  const exactPayouts = useMemo(() => plannedExactPayouts(draft), [draft]);
  const symbolOptions = useMemo(() => {
    const seen = new Set<string>();
    return draft.awards
      .filter(({ symbolId }) => {
        if (seen.has(symbolId)) return false;
        seen.add(symbolId);
        return true;
      })
      .map(({ symbolId }) => ({
        id: symbolId,
        label: symbolName(draft, symbolId),
      }));
  }, [draft]);

  const modeKey =
    scope.kind === "all"
      ? scope.awards && scope.reels
        ? "all"
        : scope.awards
          ? "awards"
          : "reels"
      : scope.kind === "distribution"
        ? scope.feature
          ? "feature-distribution"
          : "base-distribution"
        : scope.kind;

  const excludedAllReels = useMemo(
    () =>
      new Set(
        fitCountScope(draft, { kind: "all", awards: false, reels: true })
          .excluded,
      ),
    [draft],
  );

  const handleModeChange = (next: string) => {
    if (next === "all") onScope({ kind: "all", awards: true, reels: true });
    else if (next === "awards")
      onScope({ kind: "all", awards: true, reels: false });
    else if (next === "reels")
      onScope({ kind: "all", awards: false, reels: true });
    else if (next === "paytable" && symbolOptions[0])
      onScope({ kind: "paytable", symbolId: symbolOptions[0].id });
    else if (next === "reel") {
      const firstEligible =
        draft.strips.findIndex((_, idx) => !excludedAllReels.has(idx)) ?? 0;
      onScope({ kind: "reel", reel: Math.max(0, firstEligible) });
    } else if (next === "arrangement")
      onScope({ kind: "arrangement", reel: 0 });
    else if (next === "base-distribution")
      onScope({
        kind: "distribution",
        feature: false,
        symbolId: baseSymbols[0]?.id ?? "",
      });
    else if (next === "feature-distribution")
      onScope({
        kind: "distribution",
        feature: true,
        symbolId: featureSymbols[0]?.id ?? "",
      });
  };

  return (
    <div className="opt-check-list">
      <label className="opt-mini-field">
        <span>Lattice scope</span>
        <select
          aria-label="Lattice scope"
          disabled={disabled}
          value={modeKey}
          onChange={(event) => handleModeChange(event.currentTarget.value)}
        >
          <option value="awards">Paytable awards</option>
          <option value="reels">Reel counts</option>
          <option value="all">Awards and reel counts</option>
          <option value="paytable">One paytable row</option>
          <option value="reel">One reel’s counts</option>
          <option value="arrangement">One reel’s arrangement</option>
          <option value="base-distribution">Base cell weights</option>
          <option value="feature-distribution">Free Spins cell weights</option>
        </select>
      </label>

      {scope.kind === "all" && scope.reels && (
        <label className="opt-mini-field">
          <span>Reels</span>
          <select
            aria-label="Reels"
            disabled={disabled}
            value={scope.reel === undefined ? "" : String(scope.reel)}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              onScope(
                raw === ""
                  ? { kind: "all", awards: scope.awards, reels: true }
                  : {
                      kind: "all",
                      awards: scope.awards,
                      reels: true,
                      reel: Number(raw),
                    },
              );
            }}
          >
            <option value="">All eligible</option>
            {draft.strips.map((_, idx) => (
              <option
                key={idx}
                value={String(idx)}
                disabled={excludedAllReels.has(idx)}
              >
                Reel {idx + 1}
              </option>
            ))}
          </select>
        </label>
      )}

      {scope.kind === "paytable" && (
        <label className="opt-mini-field">
          <span>Symbol</span>
          <select
            aria-label="Paytable symbol"
            disabled={disabled}
            value={scope.symbolId}
            onChange={(event) =>
              onScope({ kind: "paytable", symbolId: event.currentTarget.value })
            }
          >
            {symbolOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {(scope.kind === "reel" || scope.kind === "arrangement") && (
        <label className="opt-mini-field">
          <span>Reel</span>
          <select
            aria-label="Lattice reel"
            disabled={disabled}
            value={scope.reel}
            onChange={(event) =>
              onScope({
                ...scope,
                reel: Number(event.currentTarget.value),
              })
            }
          >
            {draft.strips.map((_, idx) => (
              <option
                key={idx}
                value={idx}
                disabled={scope.kind === "reel" && excludedAllReels.has(idx)}
              >
                Reel {idx + 1}
              </option>
            ))}
          </select>
        </label>
      )}

      {scope.kind === "distribution" && (
        <label className="opt-mini-field">
          <span>Symbol weight</span>
          <select
            aria-label="Distribution symbol"
            disabled={disabled}
            value={scope.symbolId ?? ""}
            onChange={(event) =>
              onScope({
                ...scope,
                symbolId: event.currentTarget.value,
              })
            }
          >
            {(scope.feature ? featureSymbols : baseSymbols).map((sym) => (
              <option key={sym.id} value={sym.id}>
                {sym.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {(scope.kind === "arrangement" || scope.kind === "distribution") && (
        <label className="opt-mini-field">
          <span>Required payout</span>
          <select
            aria-label="Required exact payout"
            disabled={disabled}
            value={scope.requiredPayout ?? ""}
            onChange={(event) => {
              const val = event.currentTarget.value;
              const next: FitScope = val
                ? { ...scope, requiredPayout: val }
                : scope.kind === "arrangement"
                  ? { kind: "arrangement", reel: scope.reel }
                  : {
                      kind: "distribution",
                      feature: scope.feature,
                      symbolId: scope.symbolId,
                    };
              onScope(next);
            }}
          >
            <option value="">None</option>
            {exactPayouts.map((payout) => (
              <option key={payout} value={payout}>
                {multiplier(BigInt(payout))}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
