import { baseWager } from "../../round-contract/composed";
import type { GenerationReport } from "../../runs/report";
import { groupRtpContribution, percent, vesselShades } from "./format";
import { ExactOutcomes } from "./pool";

export function BucketInspectorContent({
  group,
  shade = vesselShades[0],
  isIdle = false,
  liveRunning = false,
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
  onViewTarget,
  wager = baseWager,
}: {
  group?: GenerationReport["groups"][number] | undefined;
  shade?: string | undefined;
  isIdle?: boolean | undefined;
  liveRunning?: boolean | undefined;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  wager?: bigint | undefined;
}) {
  if (!group) {
    return (
      <div className="generation-bucket-empty">
        <h3>No bucket selected</h3>
        <p>
          Start a search or select a saved result to inspect payout bucket
          retention, exact payouts, and saturation caps.
        </p>
      </div>
    );
  }
  const rtpContribution = groupRtpContribution(group, wager);
  const quotaMet =
    !isIdle &&
    (group.minimum === 0
      ? group.covered >= group.buckets.length && group.buckets.length > 0
      : group.retained >= group.minimum);
  const statusSub = group.saturated
    ? "Retention cap saturated"
    : quotaMet
      ? "Quota met · filling to cap"
      : isIdle
        ? liveRunning
          ? "Starting discovery"
          : "Waiting for launch"
        : "Filling diversity quota";
  const denom = Math.max(
    1,
    group.retentionCap ?? Math.max(group.minimum, group.retained),
  );
  const satPct = Math.min(100, Math.round((group.retained / denom) * 100));
  const totalGrids = group.buckets.reduce(
    (sum, item) => sum + item.diversity.grids,
    0,
  );
  const totalPatterns = group.buckets.reduce(
    (sum, item) => sum + item.diversity.patterns,
    0,
  );
  const totalExperiences = group.buckets.reduce(
    (sum, item) => sum + item.diversity.experiences,
    0,
  );
  const gridsPct = Math.min(100, Math.round((totalGrids / denom) * 100));
  const patternsPct =
    totalPatterns > 0 ? Math.min(100, Math.max(12, satPct)) : 0;
  const expPct = Math.min(
    100,
    totalExperiences > 0
      ? Math.max(12, Math.round((totalExperiences / denom) * 100))
      : 0,
  );
  return (
    <div className="generation-bucket-inspector generation-wside">
      <div className="generation-bucket-head">
        <h3 className="generation-bucket-title" style={{ color: shade }}>
          {group.name}
        </h3>
        <small className="generation-bucket-sub">{statusSub}</small>
      </div>
      <div className="generation-r-rows">
        <div className="generation-r-row">
          <span>Planned chance</span>
          <b>{percent.format(group.chance)}%</b>
        </div>
        <div className="generation-r-row">
          <span>RTP contribution</span>
          <b>{percent.format(rtpContribution)}%</b>
        </div>
        {group.minimum > 0 && group.retentionCap !== undefined ? (
          <div className="generation-r-row">
            <span>Quota / Cap</span>
            <b>
              {group.minimum.toLocaleString()} /{" "}
              {group.retentionCap.toLocaleString()}
            </b>
          </div>
        ) : (
          <>
            {group.minimum > 0 && (
              <div className="generation-r-row">
                <span>Seed quota</span>
                <b>{group.minimum.toLocaleString()}</b>
              </div>
            )}
            {group.retentionCap !== undefined && (
              <div className="generation-r-row">
                <span>Retention cap</span>
                <b>{group.retentionCap.toLocaleString()}</b>
              </div>
            )}
          </>
        )}
        <div className="generation-r-row">
          <span>Retained</span>
          <b
            className={
              group.saturated
                ? "generation-gold"
                : quotaMet
                  ? "generation-green"
                  : undefined
            }
          >
            {group.retained.toLocaleString()}
            {group.saturated && (
              <>
                {" · "}
                <span className="generation-saturated-badge">Saturated</span>
              </>
            )}
          </b>
        </div>
      </div>
      <div className="generation-div-grid" aria-label="Bucket diversity">
        <div className="generation-div-item">
          <small>
            <span>Seeds</span>
            <b>{group.retained.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${satPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Grids</span>
            <b>{totalGrids.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${gridsPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Patterns</span>
            <b>{totalPatterns.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${patternsPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Experiences</span>
            <b>{totalExperiences.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${expPct}%`, background: shade }} />
          </div>
        </div>
      </div>
      <ExactOutcomes
        key={group.id}
        group={group}
        shade={shade}
        weightedPayouts={weightedPayouts}
        dirtyPayout={dirtyPayout}
        onInspectPayout={onInspectPayout}
      />
      {onViewTarget && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={() => onViewTarget(group)}
        >
          View target →
        </button>
      )}
    </div>
  );
}
