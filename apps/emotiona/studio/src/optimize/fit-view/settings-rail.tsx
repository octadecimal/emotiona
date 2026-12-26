import { Button } from "@slotbench/ui/button";
import { multiplier } from "../../model/live-mix-display";
import {
  featureIndependentWeights,
  modeLabel,
} from "../../model/mode-overrides";
import type { FitStrategy } from "../../fit/fit-session";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import { strategyNames } from "./copy";
import {
  defaultWagerCostBounds,
  fitArrangementHelp,
  fitCountScope,
} from "../../fit/fit-settings";
import type {
  FitScope,
  GeneticScope,
  GeneticGeneSupport,
} from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { formatWagerMultiple } from "../../model/wager-modes";
import { LatticeScopeControls } from "./lattice-scope";
import { symbolName } from "./policy";
import type { FitSession } from "./policy";
import type { ScopeActions } from "./use-scope-actions";

export function SettingsRail({
  actions,
  currentDraft,
  isLattice,
  scope,
  geneticScope,
  support,
  exactPayouts,
  scopePillCount,
  activeRunning,
  applying,
  handleStrategySwitch,
  handleGeneToggle,
  handleWagerCostBoundChange,
  handleModeGeneToggle,
}: {
  actions: FitSession;
  currentDraft: LinesDraft;
  isLattice: boolean;
  scope: FitScope;
  geneticScope: GeneticScope;
  support: GeneticGeneSupport;
  exactPayouts: readonly string[];
  scopePillCount: number;
  activeRunning: boolean;
  applying: boolean;
  handleStrategySwitch: (next: FitStrategy) => void;
  handleGeneToggle: ScopeActions["handleGeneToggle"];
  handleWagerCostBoundChange: ScopeActions["handleWagerCostBoundChange"];
  handleModeGeneToggle: ScopeActions["handleModeGeneToggle"];
}) {
  return (
    <>
      <div className="opt-rail-sec">
        <h3 className="ui-eyebrow">Search strategy</h3>
        <SegmentedRadioGroup
          ariaLabel="Search strategy"
          value={isLattice ? "lattice" : "genetic"}
          onChange={handleStrategySwitch}
          options={[
            {
              value: "genetic",
              label: strategyNames.genetic,
              attributes: {
                title:
                  "Genetic algorithm (GA) — evolves candidates across generations and verifies finalists on independent rounds",
              },
              disabled: activeRunning || applying,
            },
            {
              value: "lattice",
              label: strategyNames.lattice,
              attributes: {
                title:
                  "Breadth-first lattice search (BFS) — tests deterministic 1–2 step neighbors around the current draft",
              },
              disabled: activeRunning || applying,
            },
          ]}
        />
      </div>

      <div className="opt-rail-sec" data-tour="optimize-scope">
        <div className="opt-rail-sec-head">
          <h3 className="ui-eyebrow">Allowed changes</h3>
          {!isLattice && (
            <span
              className="opt-rail-sec-count"
              title={`${scopePillCount} unlocked genetic algorithm (GA) gene parameters`}
            >
              {scopePillCount} adjustable
            </span>
          )}
        </div>

        {isLattice ? (
          <LatticeScopeControls
            draft={currentDraft}
            scope={scope}
            disabled={activeRunning || applying}
            onScope={(next) => actions.setScope(next)}
          />
        ) : (
          <>
            <div className="opt-check-list">
              <div className="opt-check-item">
                <label>
                  <input
                    type="checkbox"
                    checked={geneticScope.awards && support.awards}
                    disabled={!support.awards || activeRunning || applying}
                    onChange={(e) =>
                      handleGeneToggle("awards", e.currentTarget.checked)
                    }
                  />
                  Paytable awards
                </label>
                {geneticScope.awards &&
                support.awards &&
                geneticScope.paytableSymbolId ? (
                  <span className="opt-row-filter">
                    <small>
                      {symbolName(currentDraft, geneticScope.paytableSymbolId)}{" "}
                      only
                    </small>
                    <button
                      type="button"
                      className="opt-clear-filter"
                      aria-label="Clear paytable row filter"
                      disabled={activeRunning || applying}
                      onClick={() => {
                        const rest: GeneticScope = {
                          awards: geneticScope.awards,
                          reelCounts: geneticScope.reelCounts,
                          baseWeights: geneticScope.baseWeights,
                          featureWeights: geneticScope.featureWeights,
                          stripArrangement: geneticScope.stripArrangement,
                          ...(geneticScope.ruleAwards !== undefined && {
                            ruleAwards: geneticScope.ruleAwards,
                          }),
                          ...(geneticScope.gridRefillWeights !== undefined && {
                            gridRefillWeights: geneticScope.gridRefillWeights,
                          }),
                          ...(geneticScope.gridCollectWeights !== undefined && {
                            gridCollectWeights: geneticScope.gridCollectWeights,
                          }),
                          ...(geneticScope.freeSpinsRules !== undefined && {
                            freeSpinsRules: geneticScope.freeSpinsRules,
                          }),
                          ...(geneticScope.modeScopes !== undefined && {
                            modeScopes: geneticScope.modeScopes,
                          }),
                          ...(geneticScope.reel !== undefined && {
                            reel: geneticScope.reel,
                          }),
                          ...(geneticScope.requiredPayout !== undefined && {
                            requiredPayout: geneticScope.requiredPayout,
                          }),
                        };
                        actions.setGeneticScope(rest);
                      }}
                    >
                      All
                    </button>
                  </span>
                ) : (
                  <small>{currentDraft.paytable?.increment ?? "0.1"}×</small>
                )}
              </div>

              {support.reelCounts && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={
                        geneticScope.reelCounts &&
                        !geneticScope.stripArrangement
                      }
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle("reelCounts", e.currentTarget.checked)
                      }
                    />
                    Base reel counts
                  </label>
                  <small>{currentDraft.strips.length} reels · cyclic</small>
                </div>
              )}

              {support.baseWeights && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={geneticScope.baseWeights}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle("baseWeights", e.currentTarget.checked)
                      }
                    />
                    Base weights
                  </label>
                  <small>independent</small>
                </div>
              )}

              {support.featureWeights && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={geneticScope.featureWeights}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle(
                          "featureWeights",
                          e.currentTarget.checked,
                        )
                      }
                    />
                    Free Spins weights
                  </label>
                  <small>
                    {featureIndependentWeights(currentDraft)?.length ?? 0}{" "}
                    symbols
                  </small>
                </div>
              )}

              {support.ruleAwards && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(geneticScope.ruleAwards)}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle("ruleAwards", e.currentTarget.checked)
                      }
                    />
                    Win rule awards
                  </label>
                  <small>
                    {(currentDraft.winRules?.rules ?? []).reduce(
                      (sum, rule) =>
                        rule.kind === "line" ? sum : sum + rule.awards.length,
                      0,
                    )}{" "}
                    awards
                  </small>
                </div>
              )}

              {support.gridRefillWeights && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(geneticScope.gridRefillWeights)}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle(
                          "gridRefillWeights",
                          e.currentTarget.checked,
                        )
                      }
                    />
                    Grid refill weights
                  </label>
                  <small>
                    {currentDraft.gridEffects?.refill?.length ?? 0} symbols
                  </small>
                </div>
              )}

              {support.gridCollectWeights && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(geneticScope.gridCollectWeights)}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle(
                          "gridCollectWeights",
                          e.currentTarget.checked,
                        )
                      }
                    />
                    Collect coin weights
                  </label>
                  <small>opt-in</small>
                </div>
              )}

              {support.freeSpinsRules && (
                <div className="opt-check-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(geneticScope.freeSpinsRules)}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle(
                          "freeSpinsRules",
                          e.currentTarget.checked,
                        )
                      }
                    />
                    Free Spins rules
                  </label>
                  <small>opt-in</small>
                </div>
              )}

              {support.stripArrangement && (
                <div className="opt-check-item">
                  <label title="Mutually exclusive with Base reel counts — edits stop order instead of symbol counts">
                    <input
                      type="checkbox"
                      checked={geneticScope.stripArrangement}
                      disabled={activeRunning || applying}
                      onChange={(e) =>
                        handleGeneToggle(
                          "stripArrangement",
                          e.currentTarget.checked,
                        )
                      }
                    />
                    Reel arrangement
                  </label>
                  <small>replaces counts</small>
                </div>
              )}

              {support.wagerCost &&
                (() => {
                  const costBounds =
                    geneticScope.wagerCostBounds ??
                    defaultWagerCostBounds(currentDraft);
                  const formatBound = (val: string | undefined) =>
                    val ? formatWagerMultiple(val).replace(/×$/u, "") : "";
                  return (
                    <div
                      className="opt-mode-gene-group"
                      data-wager-cost-gene="true"
                    >
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            aria-label="Wager cost"
                            checked={Boolean(geneticScope.wagerCost)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleGeneToggle(
                                "wagerCost",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          Wager cost
                        </label>
                        <Button
                          type="button"
                          wrap
                          disabled={activeRunning || applying}
                          onClick={() => actions.applyPriceDiscoveryPreset()}
                        >
                          Price discovery only
                        </Button>
                      </div>
                      {geneticScope.wagerCost && costBounds && (
                        <div className="opt-inline-select-row">
                          <label className="opt-mini-field">
                            <span>Min (×)</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label="Wager cost min"
                              disabled={activeRunning || applying}
                              defaultValue={formatBound(costBounds.min)}
                              key={`wc-min-${costBounds.min}`}
                              onBlur={(e) =>
                                handleWagerCostBoundChange(
                                  "min",
                                  e.currentTarget.value,
                                )
                              }
                            />
                          </label>
                          <label className="opt-mini-field">
                            <span>Max (×)</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label="Wager cost max"
                              disabled={activeRunning || applying}
                              defaultValue={formatBound(costBounds.max)}
                              key={`wc-max-${costBounds.max}`}
                              onBlur={(e) =>
                                handleWagerCostBoundChange(
                                  "max",
                                  e.currentTarget.value,
                                )
                              }
                            />
                          </label>
                          <label className="opt-mini-field">
                            <span>Step (×)</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label="Wager cost step"
                              disabled={activeRunning || applying}
                              defaultValue={formatBound(costBounds.increment)}
                              key={`wc-step-${costBounds.increment}`}
                              onBlur={(e) =>
                                handleWagerCostBoundChange(
                                  "increment",
                                  e.currentTarget.value,
                                )
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })()}
            </div>

            {Object.entries(support.modes).map(([modeId, ms]) => {
              const isTopLevelFs = currentDraft.freeSpins?.modeId === modeId;
              const showAwards = ms.awards;
              const showReelCounts = ms.reelCounts;
              const showStripArrangement = ms.stripArrangement;
              const showWeights = ms.weights && !isTopLevelFs;
              const showRefill = ms.gridRefillWeights;
              const showCoins = ms.gridCoinWeights;
              const showHsRules = ms.holdSpinRules;
              const hasAny =
                showAwards ||
                showReelCounts ||
                showStripArrangement ||
                showWeights ||
                showRefill ||
                showCoins ||
                showHsRules;
              if (!hasAny) return null;
              const label = modeLabel(currentDraft, modeId);
              const shortTag =
                modeId === "free-spins"
                  ? "Free Spins"
                  : modeId === "hold-spin"
                    ? "Hold & Spin"
                    : label;
              const sc = geneticScope.modeScopes?.[modeId];
              const hasOverrideSection =
                showAwards ||
                showReelCounts ||
                showWeights ||
                showRefill ||
                showCoins;
              return (
                <div
                  key={modeId}
                  className="opt-mode-gene-group"
                  data-mode-genes={modeId}
                >
                  <div className="opt-mode-gene-head">
                    <span>{label}</span>
                    <small>{hasOverrideSection ? "override" : "feature"}</small>
                  </div>
                  <div className="opt-check-list">
                    {showAwards && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.awards)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "awards",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} paytable awards
                        </label>
                        <small>override</small>
                      </div>
                    )}
                    {showReelCounts && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={
                              Boolean(sc?.reelCounts) && !sc?.stripArrangement
                            }
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "reelCounts",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} reel counts
                        </label>
                        <small>cyclic</small>
                      </div>
                    )}
                    {showStripArrangement && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.stripArrangement)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "stripArrangement",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} reel arrangement
                        </label>
                        <small>replaces counts</small>
                      </div>
                    )}
                    {showWeights && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.weights)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "weights",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} weights
                        </label>
                        <small>independent</small>
                      </div>
                    )}
                    {showRefill && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.gridRefillWeights)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "gridRefillWeights",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} refill weights
                        </label>
                        <small>override</small>
                      </div>
                    )}
                    {showCoins && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.gridCoinWeights)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "gridCoinWeights",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          {shortTag} coin weights
                        </label>
                        <small>{showHsRules ? "lock coins" : "coins"}</small>
                      </div>
                    )}
                    {showHsRules && (
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={Boolean(sc?.holdSpinRules)}
                            disabled={activeRunning || applying}
                            onChange={(e) =>
                              handleModeGeneToggle(
                                modeId,
                                "holdSpinRules",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          Hold & Spin rules
                        </label>
                        <small>opt-in</small>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            <div className="opt-inline-select-row">
              {support.reelCounts &&
                (() => {
                  const excludedAllReels = new Set(
                    fitCountScope(currentDraft, {
                      kind: "all",
                      awards: false,
                      reels: true,
                    }).excluded,
                  );
                  const eligibleCount = geneticScope.stripArrangement
                    ? currentDraft.strips.length
                    : currentDraft.strips.length - excludedAllReels.size;
                  return (
                    <label className="opt-mini-field">
                      <span>Reels</span>
                      <select
                        aria-label="Reels scope"
                        disabled={activeRunning || applying}
                        value={
                          geneticScope.reel === undefined
                            ? "all"
                            : String(geneticScope.reel)
                        }
                        onChange={(e) => {
                          const raw = e.currentTarget.value;
                          const next: GeneticScope = {
                            awards: geneticScope.awards,
                            reelCounts: geneticScope.reelCounts,
                            baseWeights: geneticScope.baseWeights,
                            featureWeights: geneticScope.featureWeights,
                            stripArrangement: geneticScope.stripArrangement,
                            ...(geneticScope.ruleAwards !== undefined && {
                              ruleAwards: geneticScope.ruleAwards,
                            }),
                            ...(geneticScope.gridRefillWeights !==
                              undefined && {
                              gridRefillWeights: geneticScope.gridRefillWeights,
                            }),
                            ...(geneticScope.gridCollectWeights !==
                              undefined && {
                              gridCollectWeights:
                                geneticScope.gridCollectWeights,
                            }),
                            ...(geneticScope.freeSpinsRules !== undefined && {
                              freeSpinsRules: geneticScope.freeSpinsRules,
                            }),
                            ...(geneticScope.wagerCost !== undefined && {
                              wagerCost: geneticScope.wagerCost,
                            }),
                            ...(geneticScope.wagerCostBounds !== undefined && {
                              wagerCostBounds: geneticScope.wagerCostBounds,
                            }),
                            ...(geneticScope.modeScopes !== undefined && {
                              modeScopes: geneticScope.modeScopes,
                            }),
                            ...(geneticScope.paytableSymbolId !== undefined && {
                              paytableSymbolId: geneticScope.paytableSymbolId,
                            }),
                            ...(geneticScope.requiredPayout !== undefined && {
                              requiredPayout: geneticScope.requiredPayout,
                            }),
                            ...(raw !== "all" && { reel: Number(raw) }),
                          };
                          actions.setGeneticScope(next);
                        }}
                      >
                        <option value="all">
                          All eligible ({eligibleCount})
                        </option>
                        {currentDraft.strips.map((_, idx) => (
                          <option
                            key={idx}
                            value={String(idx)}
                            disabled={
                              !geneticScope.stripArrangement &&
                              excludedAllReels.has(idx)
                            }
                          >
                            Reel {idx + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })()}

              <label className="opt-mini-field">
                <span>Required payout</span>
                <select
                  aria-label="Required exact payout"
                  disabled={activeRunning || applying}
                  value={geneticScope.requiredPayout ?? ""}
                  onChange={(e) => {
                    const raw = e.currentTarget.value;
                    const next: GeneticScope = {
                      awards: geneticScope.awards,
                      reelCounts: geneticScope.reelCounts,
                      baseWeights: geneticScope.baseWeights,
                      featureWeights: geneticScope.featureWeights,
                      stripArrangement: geneticScope.stripArrangement,
                      ...(geneticScope.ruleAwards !== undefined && {
                        ruleAwards: geneticScope.ruleAwards,
                      }),
                      ...(geneticScope.gridRefillWeights !== undefined && {
                        gridRefillWeights: geneticScope.gridRefillWeights,
                      }),
                      ...(geneticScope.gridCollectWeights !== undefined && {
                        gridCollectWeights: geneticScope.gridCollectWeights,
                      }),
                      ...(geneticScope.freeSpinsRules !== undefined && {
                        freeSpinsRules: geneticScope.freeSpinsRules,
                      }),
                      ...(geneticScope.wagerCost !== undefined && {
                        wagerCost: geneticScope.wagerCost,
                      }),
                      ...(geneticScope.wagerCostBounds !== undefined && {
                        wagerCostBounds: geneticScope.wagerCostBounds,
                      }),
                      ...(geneticScope.modeScopes !== undefined && {
                        modeScopes: geneticScope.modeScopes,
                      }),
                      ...(geneticScope.reel !== undefined && {
                        reel: geneticScope.reel,
                      }),
                      ...(geneticScope.paytableSymbolId !== undefined && {
                        paytableSymbolId: geneticScope.paytableSymbolId,
                      }),
                      ...(raw && { requiredPayout: raw }),
                    };
                    actions.setGeneticScope(next);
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
            </div>

            {support.winRulesNonLineDisclosure && (
              <p className="opt-disclosure-note">
                Win Rules includes ways or scatter rules. Evolution evaluates
                them faithfully using the live evaluator.
              </p>
            )}

            {support.gridEffectsDisclosure && (
              <p className="opt-disclosure-note">
                Grid effects are active; reel stop order and cluster dynamics
                are preserved during evaluation.
              </p>
            )}

            {fitCountScope(currentDraft, {
              kind: "all",
              awards: false,
              reels: true,
            }).excluded.length > 0 &&
              geneticScope.reelCounts && (
                <p className="opt-fine">{fitArrangementHelp}</p>
              )}
          </>
        )}
      </div>
    </>
  );
}
