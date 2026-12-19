import { useMemo, useState } from "react";
import {
  PoolSampler,
  deriveSeedFromString,
  getArchiveDimensions,
  getArchiveLayout,
  getArchiveWager,
  projectRoundTimeline,
  type PoolStats,
  type RoundFrame,
  type VerifiedArchive,
} from "@emotiona/consumer";
import { formatSharePercentExact, formatWagerMultiplier } from "./format";
import { GridCabinet } from "./grid-cabinet";

export interface OfflinePlaytestProps {
  readonly archive: VerifiedArchive;
  readonly stats: PoolStats;
  readonly onInspectRound: (poolIndex: number) => void;
}

interface SpinRecord {
  readonly spinNumber: number;
  readonly poolIndex: number;
  readonly label: string;
  readonly payout: bigint;
  readonly seedCounter: number | null;
}

interface LastSpinDisplay {
  readonly record: SpinRecord;
  readonly finalFrame: RoundFrame;
  readonly displayGridFrame: RoundFrame;
  readonly highlightKeys: ReadonlySet<string>;
}

const STARTING_BANKROLL_SPINS = 100n;
const MAX_HISTORY = 12;

function roundLabel(
  poolIndex: number,
  ordinal: number | undefined,
  roundId: string | undefined,
): string {
  if (ordinal !== undefined) return `Ordinal #${ordinal}`;
  if (roundId !== undefined) return roundId;
  return `Round #${poolIndex}`;
}

function buildSpinDisplay(
  archive: VerifiedArchive,
  record: SpinRecord,
): LastSpinDisplay {
  const timeline = projectRoundTimeline(archive, record.poolIndex);
  const finalFrame = timeline[timeline.length - 1]!;
  let displayGridFrame = finalFrame;
  if (displayGridFrame.grid === undefined) {
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      if (timeline[i]!.grid !== undefined) {
        displayGridFrame = timeline[i]!;
        break;
      }
    }
  }
  let highlightKeys: ReadonlySet<string> = finalFrame.winningCellKeys;
  if (highlightKeys.size === 0) {
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      const candidate = timeline[i]!;
      if (candidate.winningCellKeys.size > 0) {
        highlightKeys = candidate.winningCellKeys;
        break;
      }
      if (candidate.kind === "spin-started") {
        break;
      }
    }
  }
  return {
    record,
    finalFrame,
    displayGridFrame,
    highlightKeys,
  };
}

export function OfflinePlaytest({
  archive,
  stats,
  onInspectRound,
}: OfflinePlaytestProps) {
  const samplerResult = useMemo<
    | { readonly sampler: PoolSampler; readonly error: null }
    | { readonly sampler: null; readonly error: string }
  >(() => {
    try {
      return { sampler: new PoolSampler(archive), error: null };
    } catch (error) {
      return {
        sampler: null,
        error:
          error instanceof Error
            ? error.message
            : "Could not initialize offline pool sampler.",
      };
    }
  }, [archive]);
  const dimensions = useMemo(() => getArchiveDimensions(archive), [archive]);
  const layout = useMemo(() => getArchiveLayout(archive), [archive]);
  const wager = useMemo(() => getArchiveWager(archive), [archive]);
  const startingBankroll = STARTING_BANKROLL_SPINS * wager;

  const [bankroll, setBankroll] = useState<bigint>(startingBankroll);
  const [spins, setSpins] = useState(0);
  const [hits, setHits] = useState(0);
  const [totalReturned, setTotalReturned] = useState<bigint>(0n);
  const [bestWin, setBestWin] = useState<bigint>(0n);
  const [deterministic, setDeterministic] = useState(false);
  const [seedText, setSeedText] = useState("qa-seed-1");
  const [seedCounter, setSeedCounter] = useState(0);
  const [lastSpin, setLastSpin] = useState<LastSpinDisplay | null>(null);
  const [history, setHistory] = useState<readonly SpinRecord[]>([]);
  const [spinError, setSpinError] = useState<string | null>(null);

  const seedBytes = useMemo(
    () => (deterministic ? deriveSeedFromString(seedText) : null),
    [deterministic, seedText],
  );

  if (samplerResult.sampler === null) {
    return (
      <div className="verifier-playtest">
        <div className="verifier-inline-alert" role="alert">
          <strong>Offline playtest unavailable</strong>
          <p>{samplerResult.error}</p>
        </div>
      </div>
    );
  }

  const sampler = samplerResult.sampler;

  function executeSpins(count: number): void {
    setSpinError(null);
    let nextBankroll = bankroll;
    let nextSpins = spins;
    let nextHits = hits;
    let nextReturned = totalReturned;
    let nextBest = bestWin;
    let nextSeedCounter = seedCounter;
    const recent: SpinRecord[] = [];

    try {
      for (let i = 0; i < count; i += 1) {
        const counterUsed = seedBytes !== null ? nextSeedCounter : null;
        const sampled =
          seedBytes !== null
            ? sampler.sampleBySeed(seedBytes, nextSeedCounter)
            : sampler.sampleRandom();
        if (seedBytes !== null) {
          nextSeedCounter += 1;
        }
        nextSpins += 1;
        nextBankroll = nextBankroll - wager + sampled.payout;
        nextReturned += sampled.payout;
        if (sampled.payout > 0n) {
          nextHits += 1;
        }
        if (sampled.payout > nextBest) {
          nextBest = sampled.payout;
        }
        recent.push({
          spinNumber: nextSpins,
          poolIndex: sampled.poolIndex,
          label: roundLabel(
            sampled.poolIndex,
            sampled.ordinal,
            sampled.roundId,
          ),
          payout: sampled.payout,
          seedCounter: counterUsed,
        });
      }
    } catch (error) {
      setSpinError(
        error instanceof Error
          ? error.message
          : "Offline sampling failed while drawing from the pool.",
      );
      return;
    }

    const latest = recent[recent.length - 1];
    setBankroll(nextBankroll);
    setSpins(nextSpins);
    setHits(nextHits);
    setTotalReturned(nextReturned);
    setBestWin(nextBest);
    setSeedCounter(nextSeedCounter);
    if (latest !== undefined) {
      setLastSpin(buildSpinDisplay(archive, latest));
      setHistory((prev) =>
        [...recent.reverse(), ...prev].slice(0, MAX_HISTORY),
      );
    }
  }

  function handleReset(): void {
    setBankroll(startingBankroll);
    setSpins(0);
    setHits(0);
    setTotalReturned(0n);
    setBestWin(0n);
    setSeedCounter(0);
    setLastSpin(null);
    setHistory([]);
    setSpinError(null);
  }

  const totalWagered = BigInt(spins) * wager;
  const observedRtpText =
    totalWagered > 0n
      ? formatSharePercentExact(
          { numerator: totalReturned, denominator: totalWagered },
          2,
        )
      : "—";
  const observedHitRateText =
    spins > 0
      ? formatSharePercentExact(
          { numerator: BigInt(hits), denominator: BigInt(spins) },
          2,
        )
      : "—";
  const netDelta = bankroll - startingBankroll;

  return (
    <div className="verifier-playtest">
      {spinError !== null && (
        <div className="verifier-inline-alert" role="alert">
          <strong>Sampling failed</strong>
          <p>{spinError}</p>
        </div>
      )}
      <div className="verifier-playtest-controls">
        <div className="verifier-playtest-actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() => executeSpins(1)}
          >
            Spin ({formatWagerMultiplier(wager)})
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => executeSpins(100)}
          >
            Auto 100 spins
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={handleReset}
            disabled={spins === 0}
          >
            Reset session
          </button>
        </div>

        <div className="verifier-seed-controls">
          <label className="verifier-checkbox-label">
            <input
              type="checkbox"
              checked={deterministic}
              onChange={(event) => {
                setDeterministic(event.target.checked);
                setSeedCounter(0);
              }}
            />
            <span>Deterministic seed</span>
          </label>
          {deterministic && (
            <div className="verifier-seed-input-wrap">
              <label htmlFor="verifier-playtest-seed" className="sr-only">
                Deterministic seed value
              </label>
              <input
                id="verifier-playtest-seed"
                type="text"
                value={seedText}
                onChange={(event) => {
                  setSeedText(event.target.value);
                  setSeedCounter(0);
                }}
                placeholder="Enter seed label…"
                className="verifier-text-input"
              />
              <span className="verifier-seed-counter">draw #{seedCounter}</span>
            </div>
          )}
        </div>
      </div>

      <div
        className="verifier-metrics-strip"
        aria-label="Playtest session metrics"
      >
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">Virtual Bankroll</span>
          <strong className="verifier-metric-value">
            {formatWagerMultiplier(bankroll)}
          </strong>
          <span
            className={`verifier-metric-sub ${netDelta >= 0n ? "is-positive" : "is-negative"}`}
          >
            Net {netDelta >= 0n ? "+" : ""}
            {formatWagerMultiplier(netDelta)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">Spins</span>
          <strong className="verifier-metric-value">{spins}</strong>
          <span className="verifier-metric-sub">
            Best win {formatWagerMultiplier(bestWin)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">
            Observed vs. Theoretical RTP
          </span>
          <strong className="verifier-metric-value">{observedRtpText}</strong>
          <span className="verifier-metric-sub">
            Target {formatSharePercentExact(stats.rtp, 2)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">
            Observed vs. Theoretical Hit Rate
          </span>
          <strong className="verifier-metric-value">
            {observedHitRateText}
          </strong>
          <span className="verifier-metric-sub">
            Target {formatSharePercentExact(stats.hitRate, 2)}
          </span>
        </div>
      </div>

      <div className="verifier-playtest-stage">
        <div className="verifier-stage-header">
          <div className="verifier-stage-title-group">
            <h3>
              {lastSpin
                ? `Spin #${lastSpin.record.spinNumber} · ${lastSpin.record.label}`
                : "Ready to playtest offline"}
            </h3>
            {lastSpin && (
              <div className="verifier-stage-badges">
                <span className="verifier-pill">
                  Mode: {lastSpin.finalFrame.modePath.join(" → ")}
                </span>
                <span
                  className={`verifier-pill${lastSpin.record.payout > 0n ? " is-mint" : ""}`}
                >
                  Payout: {formatWagerMultiplier(lastSpin.record.payout)}
                </span>
                {lastSpin.finalFrame.settlement.isCapped && (
                  <span className="verifier-pill is-warning">
                    Max Return Capped
                  </span>
                )}
                {lastSpin.record.seedCounter !== null && (
                  <span className="verifier-pill">
                    Seed draw #{lastSpin.record.seedCounter}
                  </span>
                )}
              </div>
            )}
          </div>
          {lastSpin && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onInspectRound(lastSpin.record.poolIndex)}
            >
              Inspect in Replay →
            </button>
          )}
        </div>

        <GridCabinet
          dimensions={lastSpin?.displayGridFrame.dimensions ?? dimensions}
          layout={lastSpin?.displayGridFrame.layout ?? layout}
          grid={lastSpin?.displayGridFrame.grid}
          winningCellKeys={lastSpin?.highlightKeys}
          spinHeld={lastSpin?.displayGridFrame.spinHeld}
          featureHeld={lastSpin?.displayGridFrame.featureHeld}
          lockedValues={lastSpin?.displayGridFrame.lockedValues}
          ariaLabel="Playtest cabinet grid"
        />

        {!lastSpin && (
          <p className="verifier-stage-empty-note">
            Draws use exact BigInt bit-masked rejection sampling over all{" "}
            {sampler.poolSize} verified pool rounds (theoretical max{" "}
            {formatWagerMultiplier(stats.maxPayout)}). Click{" "}
            <strong>Spin</strong> or <strong>Auto 100 spins</strong> to test
            locally.
          </p>
        )}
      </div>

      {history.length > 0 && (
        <div className="verifier-spin-history">
          <h4>Recent Spins</h4>
          <div className="verifier-spin-chips">
            {history.map((item) => (
              <button
                key={item.spinNumber}
                type="button"
                className={`verifier-spin-chip${item.payout > 0n ? " is-win" : ""}`}
                onClick={() => onInspectRound(item.poolIndex)}
                title={`Inspect ${item.label} in Round Replay`}
              >
                <span className="verifier-spin-chip-num">
                  #{item.spinNumber}
                </span>
                <strong>{formatWagerMultiplier(item.payout)}</strong>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
