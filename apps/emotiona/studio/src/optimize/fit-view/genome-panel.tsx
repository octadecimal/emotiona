import { Panel } from "@slotbench/ui/panel";
import { useMemo, useState } from "react";
import type { GeneticCandidateEdits } from "../../fit/fit-candidate";
import type { GeneticScope } from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import {
  buildGenomeTiles,
  formatGeneValue,
  formatGeneDelta,
} from "./genome-tiles";

type GeneFilter = "all" | "aw" | "rl" | "wt";

export function GenomePanel({
  draft,
  scope,
  edits,
  flashedGenes,
  isLattice,
  protectedCount,
}: {
  draft: LinesDraft;
  scope: GeneticScope;
  edits: GeneticCandidateEdits;
  flashedGenes?: ReadonlyMap<string, "c" | "m"> | undefined;
  isLattice: boolean;
  protectedCount: number;
}) {
  const [filter, setFilter] = useState<GeneFilter>("all");
  const model = useMemo(
    () =>
      buildGenomeTiles(
        draft,
        scope,
        edits,
        isLattice ? undefined : flashedGenes,
      ),
    [draft, edits, flashedGenes, isLattice, scope],
  );

  const visibleTiles = useMemo(
    () =>
      filter === "all"
        ? model.tiles
        : model.tiles.filter((tile) => tile.kind === filter),
    [filter, model.tiles],
  );

  return (
    <Panel
      className="opt-panel-card"
      aria-label="Adjusted values"
      data-tour="optimize-genome"
    >
      <div className="opt-panel-head">
        <h2 title="Champion genome — unlocked genetic algorithm (GA) parameters">
          Adjusted values{" "}
          <small>
            {model.totalEvolved} of {model.totalUnlocked} changed
          </small>
        </h2>
        <SegmentedRadioGroup
          ariaLabel="Filter adjustable values"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "aw", label: "Awards" },
            { value: "rl", label: "Reels" },
            {
              value: "wt",
              label: model.weightLabel,
              ...(model.hasFeatureWeights && {
                attributes: {
                  title: "Free Spins independent cell weights (FS Wt)",
                },
              }),
            },
          ]}
        />
      </div>

      <div className="opt-genome-grid">
        {visibleTiles.length > 0 ? (
          visibleTiles.map((tile) => {
            const span = Math.max(0.001, tile.maxVal - tile.minVal);
            const pct = Math.max(
              6,
              Math.min(100, ((tile.currentVal - tile.minVal) / span) * 100),
            );
            const cls = [
              "opt-gene",
              tile.kind === "wt"
                ? "wt-gene"
                : tile.kind === "rl"
                  ? "rl-gene"
                  : "",
              tile.changed ? "changed" : "",
              tile.flash ? `flash-${tile.flash}` : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <div
                key={tile.key}
                className={cls}
                title={`${tile.name}: baseline ${formatGeneValue(tile, tile.baseVal)} → ${formatGeneValue(tile, tile.currentVal)}`}
              >
                <div className="opt-gene-top">
                  <span className={`opt-gene-kind ${tile.kind}`}>
                    {tile.kindLabel}
                  </span>
                  {tile.flash && (
                    <span
                      className={`opt-gene-pip ${tile.flash === "c" ? "opt-cyan" : "opt-violet"}`}
                    >
                      {tile.flash === "c" ? "C" : "M"}
                    </span>
                  )}
                </div>
                <div className="opt-gene-name">{tile.name}</div>
                <div className="opt-gene-val">
                  <span>{formatGeneValue(tile, tile.currentVal)}</span>
                  {tile.changed ? (
                    <span
                      className={`opt-delta ${tile.currentVal > tile.baseVal ? "opt-green" : "opt-gold"}`}
                    >
                      {formatGeneDelta(tile)}
                    </span>
                  ) : (
                    <span className="opt-dim ui-label">base</span>
                  )}
                </div>
                <div className="opt-gene-bar">
                  <i style={{ width: `${pct.toFixed(0)}%` }} />
                </div>
              </div>
            );
          })
        ) : (
          <p className="opt-fine" style={{ gridColumn: "1 / -1" }}>
            No adjustable values match this filter. Enable parameter groups in
            Tuning.
          </p>
        )}
      </div>

      <div className="opt-genome-foot">
        <span>
          Tied awards synced · {protectedCount}{" "}
          {protectedCount === 1 ? "locked rule" : "locked rules"} preserved
        </span>
        <span>Canonical hash available in Candidate › Details</span>
      </div>
    </Panel>
  );
}
