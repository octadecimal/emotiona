import { menuKeyClassName } from "@slotbench/ui/menu/classes";
import { Status } from "@slotbench/ui/status";
import {
  Panel,
  PanelBody,
  PanelHeader,
  panelClassName,
} from "@slotbench/ui/panel";
import { Button } from "@slotbench/ui/button";
import { toggleClassName } from "@slotbench/ui/toggle";
import { Field } from "@slotbench/ui/field";
import { Chip, Dot, chipClassName } from "@slotbench/ui/chip";
import { createPortal } from "react-dom";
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
import {
  Fact,
  SectionInspector,
  SectionSheet,
  useSectionChrome,
  useSectionSheet,
} from "./section-chrome";
import { ChevronRightIcon } from "./verifier-icons";
import { GridCabinet } from "./grid-cabinet";
import { useVerifierReducedMotion } from "./reduced-motion";
import { playtestBeats, type MotionBeat } from "./round-motion";
import { KitLogo, useVisualKitStage } from "./visual-kit";

export interface OfflinePlaytestProps {
  readonly archive: VerifiedArchive;
  readonly stats: PoolStats;
  readonly onInspectRound: (poolIndex: number) => void;
  readonly visible?: boolean;
  readonly onControlsAvailable?: (available: boolean) => void;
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
  if (ordinal !== undefined) return `#${ordinal}`;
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
  onControlsAvailable,
}: OfflinePlaytestProps) {
  const chrome = useSectionChrome();
  const phone = chrome?.isPhone ?? false;
  const sheet = useSectionSheet<"Session" | "Seed">();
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
  const sampler = samplerResult.sampler;
  useEffect(() => {
    onControlsAvailable?.(sampler !== null);
    return () => onControlsAvailable?.(false);
  }, [sampler, onControlsAvailable]);

  useEffect(() => {
    if (!visible || !isPlaying) return;
    function onVisibilityChange() {
      if (document.hidden) snap();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [visible, isPlaying, snap]);

  function executeSpins(count: number): void {
    if (!sampler) return;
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

  useEffect(() => {
    if (!visible || !sampler || (phone && sheet.view)) return;
    function onSpace(event: KeyboardEvent) {
      if (event.code !== "Space" && event.key !== " ") return;
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        document.hidden ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, select, a[href], summary, [role="button"], [role="tab"], [contenteditable]:not([contenteditable="false"]), button:not([data-verifier-spin])',
        )
      )
        return;
      event.preventDefault();
      executeSpins(1);
    }
    window.addEventListener("keydown", onSpace);
    return () => window.removeEventListener("keydown", onSpace);
  });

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

  if (!sampler)
    return (
      <div
        className={panelClassName({ className: "verifier-inline-alert" })}
        role="alert"
      >
        <Status status="failed" />
        <div>
          <strong>Offline playtest unavailable</strong>
          <p>{samplerResult.error}</p>
        </div>
      </div>
    );

  const wagerLabel = formatWagerMultiplier(wager).replace(/\.00×$/u, "×");
  const net = (netDelta >= 0n ? "+" : "") + formatWagerMultiplier(netDelta);
  const speedControl = (
    <div
      className="ui-segments verifier-playtest-speed"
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
          {option === 0 ? "Instant" : option + "×"}
        </button>
      ))}
    </div>
  );
  const spin = (
    <Button
      type="button"
      variant={isPlaying ? "secondary" : "primary"}
      className="verifier-spin-button"
      data-verifier-spin=""
      onClick={() => executeSpins(1)}
    >
      {isPlaying ? "Snap" : "Spin · " + wagerLabel}
      {!phone && (
        <kbd className={menuKeyClassName()} aria-hidden="true">
          Space
        </kbd>
      )}
    </Button>
  );
  const auto = (
    <Button type="button" variant="secondary" onClick={() => executeSpins(100)}>
      {phone ? "Auto 100" : "Auto 100 spins"}
    </Button>
  );
  const seedSwitch = (
    <label className="verifier-seed-switch">
      <input
        type="checkbox"
        className={toggleClassName()}
        checked={deterministic}
        onChange={(event) => {
          setDeterministic(event.target.checked);
          setSeedCounter(0);
        }}
      />
      <strong>Deterministic seed</strong>
    </label>
  );
  const seedInput = (
    <label className="verifier-seed-input">
      <span className={phone ? "ui-label" : "sr-only"}>Seed</span>
      <Field
        type="text"
        value={seedText}
        onChange={(event) => {
          setSeedText(event.target.value);
          setSeedCounter(0);
        }}
        aria-label="Deterministic seed value"
      />
    </label>
  );

  const session = (
    <>
      <dl
        className="verifier-session-wells"
        aria-label="Playtest session metrics"
      >
        {[
          ["Bankroll", formatWagerMultiplier(bankroll)],
          ["Net", net],
          ["Spins", spins],
        ].map(([label, value]) => (
          <div key={label} className="ui-well">
            <dt className="ui-label">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <div className="verifier-session-return">
          <span className="ui-eyebrow">Return</span>
          <span className="ui-label">Observed</span>
          <span className="ui-label">Exact</span>
        </div>
        {[
          ["RTP", observedRtpText, formatSharePercentExact(stats.rtp, 2)],
          [
            "Hit rate",
            observedHitRateText,
            formatSharePercentExact(stats.hitRate, 2),
          ],
        ].map(([label, observed, exact]) => (
          <div key={label} className="verifier-session-return">
            <span className="ui-label">{label}</span>
            <strong>{observed}</strong>
            <span>{exact}</span>
          </div>
        ))}
        <dl className="verifier-insp-facts">
          <Fact label="Best win">{formatWagerMultiplier(bestWin)}</Fact>
        </dl>
      </div>
      <div className="verifier-session-history">
        <div className="verifier-vrow">
          <span className="ui-eyebrow">Recent spins</span>
          <span className="verifier-spacer" />
          {history.length > 0 && (
            <span className="ui-label">select one to replay it</span>
          )}
        </div>
        {history.length > 0 ? (
          <div className="verifier-spin-chips">
            {history.map((item, index) => (
              <button
                key={item.spinNumber}
                type="button"
                className={chipClassName({
                  className:
                    index === 0
                      ? "ui-chip-win"
                      : item.payout > 0n
                        ? "verifier-recent-win"
                        : undefined,
                })}
                onClick={() => {
                  if (phone) sheet.close();
                  onInspectRound(item.poolIndex);
                }}
                title={"Inspect " + item.label + " in Round replay"}
              >
                <span>#{item.spinNumber}</span>
                <strong>{formatWagerMultiplier(item.payout)}</strong>
              </button>
            ))}
          </div>
        ) : (
          <p className="verifier-text-secondary">None yet.</p>
        )}
      </div>
      <Button
        type="button"
        variant="secondary"
        className="verifier-insp-action"
        onClick={handleReset}
        disabled={spins === 0 && !isPlaying}
      >
        Reset session
      </Button>
    </>
  );
  return (
    <div className="verifier-section-stack verifier-playtest">
      {spinError !== null && (
        <div
          className={panelClassName({ className: "verifier-inline-alert" })}
          role="alert"
        >
          <Status status="failed" />
          <div>
            <strong>Sampling failed</strong>
            <p>{spinError}</p>
          </div>
        </div>
      )}
      <Panel className="verifier-playtest-panel">
        <PanelHeader className="verifier-round-heading">
          <h2 className="ui-heading">
            {displayedRecord
              ? "Spin " + displayedRecord.spinNumber
              : "Ready to playtest"}
          </h2>
          <Chip
            className="verifier-beat"
            role="status"
            data-motion-beat={activeBeat?.kind ?? "idle"}
          >
            {activeBeat && <Dot live aria-hidden={undefined} />}
            {activeBeat?.label ?? (settledSpin ? "Settled" : "Ready")}
          </Chip>
          <span className="verifier-spacer" />
          <span className="ui-label verifier-nowrap">
            {phone
              ? displayedRecord && "Round " + displayedRecord.label
              : "Wager " + wagerLabel + " per round"}
          </span>
        </PanelHeader>
        <PanelBody className="verifier-round-body">
          <div className="verifier-cabinet-stage" {...stage}>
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
          </div>
          {settledSpin && (
            <div className="verifier-vrow verifier-event-summary">
              <span className="ui-figure">
                {settledSpin.record.payout > 0n ? "+" : ""}
                {formatWagerMultiplier(settledSpin.record.payout)}
              </span>
              {settledSpin.finalFrame.settlement.isCapped && (
                <Chip variant="attention">
                  <Dot aria-hidden={undefined} />
                  Capped
                </Chip>
              )}
              <div className="verifier-detail-label">
                <strong>
                  {settledSpin.record.payout > 0n ? "Win" : "No win"}
                </strong>
                <span className="ui-label">
                  {!phone && "Round " + settledSpin.record.label + " · "}
                  Mode {settledSpin.finalFrame.modePath.join(" → ")}
                  {settledSpin.record.seedCounter !== null &&
                    " · seed draw #" + settledSpin.record.seedCounter}
                </span>
              </div>
              <Button
                type="button"
                className="verifier-detail-open"
                aria-label="Inspect in Replay"
                onClick={() => onInspectRound(settledSpin.record.poolIndex)}
              >
                {phone ? "Replay" : "Inspect in Replay"} <ChevronRightIcon />
              </Button>
            </div>
          )}
          {!displayedRecord && (
            <p className="verifier-text-secondary verifier-playtest-ready">
              Each spin draws from all{" "}
              {sampler.poolSize.toLocaleString("en-US")} verified rounds by
              their exact weights. The largest payout is{" "}
              {formatWagerMultiplier(stats.maxPayout)}.
            </p>
          )}
          {!phone && (
            <>
              <div className="verifier-vrow verifier-spin-actions">
                {spin}
                {auto}
                {speedControl}
              </div>
              <div className="verifier-vrow verifier-seed-controls">
                {seedSwitch}
                {deterministic ? (
                  <>
                    {seedInput}
                    <span className="ui-label">draw #{seedCounter}</span>
                  </>
                ) : (
                  <span className="ui-label">off · each spin is random</span>
                )}
              </div>
            </>
          )}
        </PanelBody>
      </Panel>

      {phone && (
        <>
          <button
            type="button"
            className={panelClassName({
              className: "verifier-session-summary",
            })}
            aria-label="Open session"
            onClick={(event) => sheet.open("Session", event.currentTarget)}
          >
            {[
              ["Net", net],
              ["RTP", observedRtpText],
              ["Spins", spins],
            ].map(([label, value]) => (
              <span key={label} className="verifier-detail-label">
                <span className="ui-label">{label}</span>
                <strong>{value}</strong>
              </span>
            ))}
            <span className="ui-label">Session</span>
            <ChevronRightIcon />
          </button>
          <div className="verifier-vrow verifier-phone-play-options">
            {speedControl}
            <Button
              type="button"
              variant="secondary"
              onClick={(event) => sheet.open("Seed", event.currentTarget)}
            >
              Seed
            </Button>
          </div>
          {visible &&
            chrome?.dock &&
            createPortal(
              <>
                {auto}
                {spin}
              </>,
              chrome.dock,
            )}
          {visible && sheet.view === "Session" && (
            <SectionSheet label="Session" onClose={sheet.close}>
              <h3 className="ui-heading">Session</h3>
              {session}
            </SectionSheet>
          )}
          {visible && sheet.view === "Seed" && (
            <SectionSheet label="Deterministic seed" onClose={sheet.close}>
              {seedSwitch}
              <p className="ui-label">The same seed gives the same spins.</p>
              {deterministic && (
                <>
                  {seedInput}
                  <p className="ui-label">
                    At draw #{seedCounter}. A new seed starts again at draw #0.
                  </p>
                </>
              )}
            </SectionSheet>
          )}
        </>
      )}
      {!chrome
        ? session
        : visible && (
            <SectionInspector
              tabs={["Session"]}
              active="Session"
              onChange={() => undefined}
            >
              {session}
            </SectionInspector>
          )}
    </div>
  );
}
