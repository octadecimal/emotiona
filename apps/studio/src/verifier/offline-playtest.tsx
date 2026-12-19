import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useVerifierReducedMotion } from "./reduced-motion";
import { playtestBeats, type MotionBeat } from "./round-motion";
import { KitLogo, useVisualKitStage } from "./visual-kit";

export interface OfflinePlaytestProps {
  readonly archive: VerifiedArchive;
  readonly stats: PoolStats;
  readonly onInspectRound: (poolIndex: number) => void;
  readonly visible?: boolean;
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
const SPEEDS = [1, 2, 0] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];

interface ActiveSpin {
  readonly display: LastSpinDisplay;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface PlaybackFrame {
  readonly beat: MotionBeat;
  readonly key: number;
  readonly record: SpinRecord;
}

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
  timeline: readonly RoundFrame[],
  record: SpinRecord,
): LastSpinDisplay {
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
  visible = true,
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
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [playback, setPlayback] = useState<PlaybackFrame | null>(null);
  const prefersReducedMotion = useVerifierReducedMotion();
  const stage = useVisualKitStage();
  const activeSpin = useRef<ActiveSpin | null>(null);

  const seedBytes = useMemo(
    () => (deterministic ? deriveSeedFromString(seedText) : null),
    [deterministic, seedText],
  );

  const commitSpins = useCallback(
    (recent: readonly SpinRecord[], display: LastSpinDisplay) => {
      let returned = 0n;
      let countHits = 0;
      let best = 0n;
      for (const { payout } of recent) {
        returned += payout;
        if (payout > 0n) countHits += 1;
        if (payout > best) best = payout;
      }
      setBankroll((value) => value - wager * BigInt(recent.length) + returned);
      setSpins((value) => value + recent.length);
      setHits((value) => value + countHits);
      setTotalReturned((value) => value + returned);
      setBestWin((value) => (value > best ? value : best));
      setLastSpin(display);
      const newestFirst = [...recent].reverse();
      setHistory((value) => [...newestFirst, ...value].slice(0, MAX_HISTORY));
    },
    [wager],
  );

  const cancelSpin = useCallback(() => {
    const active = activeSpin.current;
    if (active !== null) {
      clearTimeout(active.timer);
      activeSpin.current = null;
    }
    return active?.display;
  }, []);

  const snap = useCallback(() => {
    const display = cancelSpin();
    if (!display) return false;
    setPlayback(null);
    commitSpins([display.record], display);
    return true;
  }, [cancelSpin, commitSpins]);

  useEffect(() => {
    setPlayback(null);
    return () => {
      cancelSpin();
    };
  }, [archive, cancelSpin]);

  useEffect(() => {
    if (!visible || prefersReducedMotion) snap();
  }, [visible, prefersReducedMotion, snap]);

  const isPlaying = playback !== null;
  useEffect(() => {
    if (!visible || !isPlaying) return;
    function onVisibilityChange() {
      if (document.hidden) snap();
    }
    function onSpace(event: KeyboardEvent) {
      if (event.code !== "Space" && event.key !== " ") return;
      if (event.defaultPrevented || event.repeat || document.hidden) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), button:not([data-verifier-snap])',
        )
      )
        return;
      if (snap()) event.preventDefault();
    }
    window.addEventListener("keydown", onSpace);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onSpace);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [visible, isPlaying, snap]);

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
    const snapped = snap();
    if (snapped && count === 1) return;
    let nextSpins = spins + Number(snapped);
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
      const latest = recent[recent.length - 1]!;
      const timeline = projectRoundTimeline(archive, latest.poolIndex);
      const display = buildSpinDisplay(timeline, latest);
      setSeedCounter(nextSeedCounter);
      if (
        count === 1 &&
        speed > 0 &&
        !prefersReducedMotion &&
        visible &&
        !document.hidden
      ) {
        const beats = playtestBeats(timeline, speed);
        const active: ActiveSpin = { display, timer: undefined };
        activeSpin.current = active;
        let key = 0;
        function advance() {
          if (activeSpin.current !== active) return;
          const next = beats.next();
          if (next.done) {
            snap();
            return;
          }
          setPlayback({ beat: next.value, key: key++, record: latest });
          active.timer = setTimeout(advance, next.value.waitMs);
        }
        advance();
      } else {
        commitSpins(recent, display);
      }
    } catch (error) {
      setSpinError(
        error instanceof Error
          ? error.message
          : "Offline sampling failed while drawing from the pool.",
      );
    }
  }

  function handleReset(): void {
    cancelSpin();
    setPlayback(null);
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
  const activeBeat = playback?.beat;
  const displayFrame = activeBeat?.frame ?? lastSpin?.displayGridFrame;
  const settledSpin = playback === null ? lastSpin : null;
  const displayedRecord = playback?.record ?? lastSpin?.record;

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
            data-verifier-snap={isPlaying ? "" : undefined}
            onClick={() => executeSpins(1)}
          >
            {isPlaying
              ? "Snap (Space)"
              : `Spin (${formatWagerMultiplier(wager)})`}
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
            disabled={spins === 0 && !isPlaying}
          >
            Reset session
          </button>
        </div>

        <div
          className="verifier-playtest-speed"
          role="group"
          aria-label="Playback speed"
        >
          {SPEEDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === speed}
              onClick={() => {
                setSpeed(option);
                if (option === 0) snap();
              }}
            >
              {option === 0 ? "Instant" : `${option}×`}
            </button>
          ))}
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

      <div className="verifier-playtest-stage" {...stage}>
        <div className="verifier-stage-header">
          <div className="verifier-stage-title-group">
            <h3>
              {displayedRecord
                ? `Spin #${displayedRecord.spinNumber} · ${displayedRecord.label}`
                : "Ready to playtest offline"}
            </h3>
            {settledSpin && (
              <div className="verifier-stage-badges">
                <span className="verifier-pill">
                  Mode: {settledSpin.finalFrame.modePath.join(" → ")}
                </span>
                <span
                  className={`verifier-pill${settledSpin.record.payout > 0n ? " is-mint" : ""}`}
                >
                  Payout: {formatWagerMultiplier(settledSpin.record.payout)}
                </span>
                {settledSpin.finalFrame.settlement.isCapped && (
                  <span className="verifier-pill is-warning">
                    Max Return Capped
                  </span>
                )}
                {settledSpin.record.seedCounter !== null && (
                  <span className="verifier-pill">
                    Seed draw #{settledSpin.record.seedCounter}
                  </span>
                )}
              </div>
            )}
          </div>
          {settledSpin && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onInspectRound(settledSpin.record.poolIndex)}
            >
              Inspect in Replay →
            </button>
          )}
        </div>

        <KitLogo />
        <GridCabinet
          dimensions={displayFrame?.dimensions ?? dimensions}
          layout={displayFrame?.layout ?? layout}
          grid={displayFrame?.grid}
          winningCellKeys={
            activeBeat?.frame.winningCellKeys ?? settledSpin?.highlightKeys
          }
          spinHeld={displayFrame?.spinHeld}
          featureHeld={displayFrame?.featureHeld}
          lockedValues={displayFrame?.lockedValues}
          cellMotions={activeBeat?.cells}
          motionKey={playback?.key}
          highlight={activeBeat?.kind === "highlight"}
          ariaLabel="Playtest cabinet grid"
        />
        <span
          className="verifier-beat"
          role="status"
          data-motion-beat={activeBeat?.kind ?? "idle"}
        >
          {activeBeat?.label ?? (settledSpin ? "Settled" : "Ready")}
        </span>

        {!displayedRecord && (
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
