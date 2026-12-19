import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { readNaturalEvidence } from "../analysis/read-run";
import type { GenerationReport } from "../generation/report";
import {
  useGenerationSelection,
  type SavedGenerationRun,
} from "../generation/selection";
import { resolveLines } from "../round-contract/resolution";
import { useStudioValue } from "../studio-preview/draft";
import {
  linesAuthoringJson,
  type LinesDraft,
} from "../studio-preview/lines-draft";
import type { PlaytestWorkspaceProps } from "../studio-preview/registry";
import {
  playAudioEnabledChime,
  playFeatureEntryChime,
  playFeatureStepChime,
  playWinChime,
  unlockPlaytestAudio,
} from "./audio";
import {
  LiveMathCabinet,
  type AutoSpinStopRules,
  type CabinetFrameState,
  type PlaytestSpeed,
} from "./cabinet";
import {
  bigWinMicros,
  buildPlaytestChoreography,
  formatMicrosX,
  initialPreviewGrid,
  wagerMicros,
} from "./choreography";
import {
  fetchJobPlaytest,
  fetchNaturalPlaytest,
  freshPlaytestSeed,
  maxPlaytestStepsForDraft,
  type PlaytestRound,
  type PlaytestSource,
} from "./client";
import {
  decodeNaturalPlaytestReference,
  type NaturalPlaytestReference,
} from "./session";
import {
  resolvePlaytestSource,
  sourceHudLabel,
  type PlaytestSourceResolution,
} from "./source-model";
import { PlaytestTelemetryRail, type PlaytestRailTab } from "./telemetry";
import "./playtest.css";

const autoBatchSize = 10;
const bigWinStopMicros = 5_000_000n;

export interface PlaytestSessionSnapshot {
  readonly source: PlaytestSource;
  readonly sourceResolution: PlaytestSourceResolution;
  readonly sessionSeed: string;
  readonly startBankrollMicros: bigint;
  readonly balanceMicros: bigint;
  readonly history: readonly PlaytestRound[];
  readonly selectedRun: SavedGenerationRun | null;
  readonly runReport: GenerationReport | null;
  readonly draft: LinesDraft;
  readonly spinning: boolean;
  readonly onChangeStartBankroll: (units: number) => void;
  readonly onResetSession: () => void;
}

export interface PlaytestViewProps extends PlaytestWorkspaceProps<LinesDraft> {
  readonly renderRightRail?: (snapshot: PlaytestSessionSnapshot) => ReactNode;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function makeIdleFrame(
  draft: LinesDraft,
  source: PlaytestSource,
  gridKey: number,
  subtitle = "Click Spin or press Space",
): CabinetFrameState {
  return {
    mode: "base",
    grid: initialPreviewGrid(draft),
    gridKey,
    winCells: new Set(),
    winLines: [],
    heldCells: new Set(),
    featureHeldCells: new Set(),
    lockedValues: new Map(),
    changedCells: new Set(),
    nearMissCols: [],
    dropping: false,
    isTrigger: false,
    hudBadge: sourceHudLabel(source),
    hudBadgeTone: "mint",
    hudText: "Ready · 1× wager per paid round",
    hudMetaLabel: "Cap",
    hudMetaValue: formatMicrosX(draft.targets.cap),
    showSkipFeature: false,
    amountText: "0×",
    amountTone: "none",
    outcomeSub: subtitle,
    chips: [{ text: "Exploratory · outside pool evidence", tone: "muted" }],
    canInspectLatest: false,
  };
}

function formatSeedChip(seed: string, spinCount: number): string {
  return `${seed.slice(0, 4)}·${String(spinCount).padStart(4, "0")}`;
}

export function PlaytestView({
  draft,
  returnStage,
  launchOptions,
  openStage,
  renderRightRail,
}: PlaytestViewProps) {
  const revision = useStudioValue(draft.revision);
  const draftValue = revision.value;
  const selection = useGenerationSelection();
  const selectedRun = selection?.current ?? null;
  const runReport = selection?.report ?? null;
  const owner = selection?.owner ?? "";

  const authoringJson = useMemo(
    () => linesAuthoringJson(draftValue),
    [draftValue],
  );
  const [resolvedDraftMath, setResolvedDraftMath] = useState<{
    readonly authoringJson: string;
    readonly mathHash: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void resolveLines(authoringJson)
      .then(({ mathHash }) => {
        if (active) setResolvedDraftMath({ authoringJson, mathHash });
      })
      .catch(() => {
        if (active) setResolvedDraftMath(null);
      });
    return () => {
      active = false;
    };
  }, [authoringJson]);

  const draftMathHash =
    resolvedDraftMath?.authoringJson === authoringJson
      ? resolvedDraftMath.mathHash
      : null;

  const sourceResolution = useMemo(
    () =>
      resolvePlaytestSource({
        fromStage: launchOptions?.fromStage ?? returnStage,
        requestedSource: launchOptions?.source,
        draftMathHash,
        selectedRun,
        runReport,
      }),
    [draftMathHash, launchOptions, returnStage, runReport, selectedRun],
  );

  const [sourceChoice, setSourceChoice] = useState<PlaytestSource | null>(null);
  const activeSource: PlaytestSource = useMemo(() => {
    const candidate = sourceChoice ?? sourceResolution.defaultSource;
    if (candidate === "final" && !sourceResolution.finalAvailable) {
      return "natural-draft";
    }
    if (candidate === "natural" && !sourceResolution.showFrozenNatural) {
      return "natural-draft";
    }
    return candidate;
  }, [
    sourceChoice,
    sourceResolution.defaultSource,
    sourceResolution.finalAvailable,
    sourceResolution.showFrozenNatural,
  ]);

  const [sessionSeed, setSessionSeed] = useState<string>(() =>
    freshPlaytestSeed(),
  );
  const [speed, setSpeed] = useState<PlaytestSpeed>(1);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [startBankrollMicros, setStartBankrollMicros] =
    useState<bigint>(100_000_000n);
  const [balanceMicros, setBalanceMicros] = useState<bigint>(100_000_000n);
  const [history, setHistory] = useState<readonly PlaytestRound[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [autoRemaining, setAutoRemaining] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stopRules, setStopRules] = useState<AutoSpinStopRules>({
    stopOnFeature: true,
    stopOnBig: false,
    stopOnZero: false,
  });
  const [railTab, setRailTab] = useState<PlaytestRailTab>("session");
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);
  const [naturalRefCache, setNaturalRefCache] = useState<{
    readonly key: string;
    readonly value: NaturalPlaytestReference | null;
  } | null>(null);

  const naturalRunKey =
    selectedRun &&
    runReport &&
    owner &&
    (activeSource === "natural" ||
      (activeSource === "natural-draft" && !sourceResolution.diverged))
      ? `${selectedRun.id}|${selectedRun.inputDigest}|${selectedRun.resultDigest}|${runReport.snapshotHash}`
      : null;

  useEffect(() => {
    if (!naturalRunKey || !selectedRun || !runReport) return;
    if (naturalRefCache?.key === naturalRunKey) return;
    const controller = new AbortController();
    void readNaturalEvidence(selectedRun.id, controller.signal)
      .then((raw) => {
        if (controller.signal.aborted) return;
        const decoded = decodeNaturalPlaytestReference(raw, {
          inputDigest: selectedRun.inputDigest,
          resultDigest: selectedRun.resultDigest,
          snapshotHash: runReport.snapshotHash,
        });
        setNaturalRefCache({ key: naturalRunKey, value: decoded });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setNaturalRefCache({ key: naturalRunKey, value: null });
        }
      });
    return () => controller.abort();
  }, [naturalRefCache?.key, naturalRunKey, runReport, selectedRun]);

  const naturalReference =
    naturalRunKey !== null && naturalRefCache?.key === naturalRunKey
      ? naturalRefCache.value
      : null;

  const gridKeyRef = useRef(1);
  const [frame, setFrame] = useState<CabinetFrameState>(() =>
    makeIdleFrame(draftValue, activeSource, gridKeyRef.current),
  );

  // Refs for race-free async spin & auto-spin execution
  const sessionEpochRef = useRef(0);
  const requestAbortRef = useRef<AbortController | null>(null);
  const activeTimerRef = useRef<number | null>(null);
  const activeWaitResolveRef = useRef<(() => void) | null>(null);
  const autoTimerRef = useRef<number | null>(null);
  const spinningRef = useRef(false);
  const skipRequestedRef = useRef(false);
  const autoRemainingRef = useRef(0);
  const queueRef = useRef<PlaytestRound[]>([]);
  const nextFetchIndexRef = useRef(0);
  const committedCountRef = useRef(0);
  const balanceMicrosRef = useRef(balanceMicros);
  const speedRef = useRef(speed);
  const audioEnabledRef = useRef(audioEnabled);
  const stopRulesRef = useRef(stopRules);
  const activeSourceRef = useRef(activeSource);
  const sessionSeedRef = useRef(sessionSeed);
  const draftValueRef = useRef(draftValue);
  const authoringJsonRef = useRef(authoringJson);
  const draftMathHashRef = useRef(draftMathHash);
  const selectedRunRef = useRef(selectedRun);
  const runReportRef = useRef(runReport);
  const ownerRef = useRef(owner);

  balanceMicrosRef.current = balanceMicros;
  speedRef.current = speed;
  audioEnabledRef.current = audioEnabled;
  stopRulesRef.current = stopRules;
  activeSourceRef.current = activeSource;
  sessionSeedRef.current = sessionSeed;
  draftValueRef.current = draftValue;
  authoringJsonRef.current = authoringJson;
  draftMathHashRef.current = draftMathHash;
  selectedRunRef.current = selectedRun;
  runReportRef.current = runReport;
  ownerRef.current = owner;

  const clearTimers = useCallback(() => {
    if (activeTimerRef.current !== null) {
      window.clearTimeout(activeTimerRef.current);
      activeTimerRef.current = null;
    }
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    const resolve = activeWaitResolveRef.current;
    activeWaitResolveRef.current = null;
    resolve?.();
  }, []);

  const cancelAllPendingWork = useCallback(() => {
    sessionEpochRef.current += 1;
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
    clearTimers();
    spinningRef.current = false;
    skipRequestedRef.current = false;
    autoRemainingRef.current = 0;
    queueRef.current = [];
    setSpinning(false);
    setAutoRemaining(0);
  }, [clearTimers]);

  useEffect(() => {
    return () => {
      cancelAllPendingWork();
    };
  }, [cancelAllPendingWork]);

  const resetSession = useCallback(
    (options?: {
      readonly freshSeed?: boolean;
      readonly nextStartBankrollMicros?: bigint;
      readonly nextSource?: PlaytestSource;
      readonly subtitle?: string;
    }) => {
      cancelAllPendingWork();
      const targetStart =
        options?.nextStartBankrollMicros ?? startBankrollMicros;
      const targetSource = options?.nextSource ?? activeSourceRef.current;
      if (options?.freshSeed) {
        const nextSeed = freshPlaytestSeed();
        sessionSeedRef.current = nextSeed;
        setSessionSeed(nextSeed);
      }
      if (options?.nextStartBankrollMicros !== undefined) {
        setStartBankrollMicros(targetStart);
      }
      nextFetchIndexRef.current = 0;
      committedCountRef.current = 0;
      balanceMicrosRef.current = targetStart;
      setBalanceMicros(targetStart);
      setHistory([]);
      setRailTab("session");
      setInspectedIndex(null);
      setErrorMessage(null);
      gridKeyRef.current += 1;
      setFrame(
        makeIdleFrame(
          draftValueRef.current,
          targetSource,
          gridKeyRef.current,
          options?.subtitle ?? "Fresh session · Click Spin or Auto",
        ),
      );
    },
    [cancelAllPendingWork, startBankrollMicros],
  );

  // Reset cleanly whenever source, selected run digests, or live draft mathHash changes
  const sessionScopeKey = `${activeSource}|${selectedRun?.id ?? ""}|${selectedRun?.inputDigest ?? ""}|${selectedRun?.resultDigest ?? ""}|${activeSource === "natural-draft" ? (draftMathHash ?? "") : ""}`;
  const previousScopeKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const prev = previousScopeKeyRef.current;
    previousScopeKeyRef.current = sessionScopeKey;
    if (prev === null || prev === sessionScopeKey) return;
    // Ignore the initial null -> hash hydration (even if the user clicked Spin immediately).
    const prevParts = prev.split("|");
    const nextParts = sessionScopeKey.split("|");
    const onlyHashHydrated =
      prevParts[0] === nextParts[0] &&
      prevParts[1] === nextParts[1] &&
      prevParts[2] === nextParts[2] &&
      prevParts[3] === nextParts[3] &&
      prevParts[4] === "";
    if (onlyHashHydrated) return;
    resetSession({
      nextSource: activeSource,
      subtitle: "Fresh session · Click Spin or Auto",
    });
  }, [activeSource, resetSession, sessionScopeKey]);

  const delayMs = useCallback((ms: number): number => {
    if (
      speedRef.current === 0 ||
      skipRequestedRef.current ||
      prefersReducedMotion()
    ) {
      return 0;
    }
    return Math.round(ms / speedRef.current);
  }, []);

  const waitDelay = useCallback(
    (ms: number): Promise<void> => {
      const actual = delayMs(ms);
      if (actual <= 0) return Promise.resolve();
      return new Promise((resolve) => {
        activeWaitResolveRef.current = resolve;
        activeTimerRef.current = window.setTimeout(() => {
          activeTimerRef.current = null;
          activeWaitResolveRef.current = null;
          resolve();
        }, actual);
      });
    },
    [delayMs],
  );

  const stopAuto = useCallback((reason?: string) => {
    autoRemainingRef.current = 0;
    setAutoRemaining(0);
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    // Drop unused prefetched spins and align nextFetchIndex to committed + active spin.
    queueRef.current = [];
    nextFetchIndexRef.current =
      committedCountRef.current + (spinningRef.current ? 1 : 0);
    if (!spinningRef.current && requestAbortRef.current) {
      requestAbortRef.current.abort();
      requestAbortRef.current = null;
    }
    if (reason) {
      setFrame((previous) => ({ ...previous, outcomeSub: reason }));
    }
  }, []);

  const fetchNextRound = useCallback(
    async (epoch: number): Promise<PlaytestRound | null> => {
      const buffered = queueRef.current.shift();
      if (buffered) return buffered;

      const source = activeSourceRef.current;
      const startIndex = nextFetchIndexRef.current;
      const desiredCount =
        autoRemainingRef.current > 0
          ? Math.min(autoBatchSize, autoRemainingRef.current)
          : 1;

      const controller = new AbortController();
      requestAbortRef.current = controller;

      let rounds: readonly PlaytestRound[];
      if (source === "natural-draft") {
        let mathHash = draftMathHashRef.current;
        if (!mathHash) {
          const targetAuthoringJson = authoringJsonRef.current;
          const resolved = await resolveLines(targetAuthoringJson);
          if (epoch !== sessionEpochRef.current || controller.signal.aborted) {
            return null;
          }
          mathHash = resolved.mathHash;
          draftMathHashRef.current = mathHash;
          setResolvedDraftMath({
            authoringJson: targetAuthoringJson,
            mathHash,
          });
        }
        const parsedDraftObj = JSON.parse(authoringJsonRef.current) as Readonly<
          Record<string, unknown>
        >;
        const batch = await fetchNaturalPlaytest(
          {
            draft: authoringJsonRef.current,
            mathHash,
            sessionSeed: sessionSeedRef.current,
            startIndex,
            count: desiredCount,
            rules: {
              stepLimit: maxPlaytestStepsForDraft(parsedDraftObj),
              cap: draftValueRef.current.targets.cap,
            },
            ...(draftValueRef.current.maximumReturnPolicy !== undefined
              ? { policy: draftValueRef.current.maximumReturnPolicy }
              : {}),
          },
          controller.signal,
        );
        rounds = batch.rounds;
      } else {
        const run = selectedRunRef.current;
        const report = runReportRef.current;
        if (!run || !report) {
          throw new Error("Select a retained generation run to playtest.");
        }
        const batch = await fetchJobPlaytest(
          {
            jobId: run.id,
            owner: ownerRef.current,
            inputDigest: run.inputDigest,
            resultDigest: run.resultDigest,
            source,
            sessionSeed: sessionSeedRef.current,
            startIndex,
            count: desiredCount,
            expectedMathHash: report.snapshotHash,
          },
          controller.signal,
        );
        rounds = batch.rounds;
      }

      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
      }
      if (epoch !== sessionEpochRef.current || controller.signal.aborted) {
        return null;
      }

      nextFetchIndexRef.current = startIndex + rounds.length;
      const [first, ...rest] = rounds;
      if (rest.length > 0) {
        queueRef.current.push(...rest);
      }
      return first ?? null;
    },
    [],
  );

  const executeSpinRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const executeSpin = useCallback(async () => {
    const source = activeSourceRef.current;
    if (source === "final" && !sourceResolution.finalAvailable) return;

    if (audioEnabledRef.current) {
      unlockPlaytestAudio();
    }

    if (spinningRef.current) {
      skipRequestedRef.current = true;
      clearTimers();
      return;
    }

    const epoch = sessionEpochRef.current;
    spinningRef.current = true;
    skipRequestedRef.current = false;
    setSpinning(true);
    setErrorMessage(null);

    const spinNumber = committedCountRef.current + 1;
    setFrame((previous) => ({
      ...previous,
      hudText: `Spinning #${spinNumber}…`,
      showSkipFeature: false,
    }));

    let round: PlaytestRound | null;
    try {
      round = await fetchNextRound(epoch);
    } catch (error) {
      if (epoch !== sessionEpochRef.current) return;
      spinningRef.current = false;
      setSpinning(false);
      stopAuto();
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Could not complete playtest spin.";
      setErrorMessage(message);
      setFrame((previous) => ({
        ...previous,
        hudText: "Spin interrupted",
        outcomeSub: message,
      }));
      return;
    }

    if (!round || epoch !== sessionEpochRef.current) return;

    const currentDraft = draftValueRef.current;
    const choreography = buildPlaytestChoreography(round, currentDraft);
    const instant =
      speedRef.current === 0 ||
      skipRequestedRef.current ||
      prefersReducedMotion();

    // Phase 1: Base grid reveal drop (with near-miss anticipation halo if applicable)
    if (!instant) {
      gridKeyRef.current += 1;
      setFrame((previous) => ({
        ...previous,
        mode: "base",
        grid: choreography.baseGrid,
        gridKey: gridKeyRef.current,
        winCells: new Set(),
        winLines: [],
        heldCells: new Set(),
        featureHeldCells: new Set(),
        changedCells: new Set(),
        nearMissCols: choreography.nearMissCols,
        dropping: true,
        isTrigger: false,
        hudBadge: sourceHudLabel(source),
        hudBadgeTone: "mint",
        hudText: `Spinning #${round.index + 1}…`,
        showSkipFeature: false,
        canInspectLatest: false,
      }));
      await waitDelay(290);
      if (epoch !== sessionEpochRef.current) return;
    }

    // Phase 2: Highlight base wins / trigger
    const shouldAnimateSteps =
      choreography.steps.length > 0 &&
      !skipRequestedRef.current &&
      speedRef.current !== 0 &&
      !prefersReducedMotion();

    if (shouldAnimateSteps) {
      for (const step of choreography.steps) {
        if (skipRequestedRef.current || epoch !== sessionEpochRef.current) {
          break;
        }
        if (step.featureEntryBanner) {
          const banner = step.featureEntryBanner;
          if (audioEnabledRef.current) playFeatureEntryChime();
          setFrame({
            mode: banner.tone,
            grid: choreography.baseGrid,
            gridKey: gridKeyRef.current,
            winCells: choreography.baseWinCells,
            winLines: choreography.baseWinLines,
            heldCells: new Set(),
            featureHeldCells: new Set(),
            lockedValues: new Map(),
            changedCells: new Set(),
            nearMissCols: [],
            dropping: false,
            isTrigger: choreography.baseIsTrigger,
            hudBadge: banner.badge,
            hudBadgeTone: banner.tone,
            hudText: banner.title,
            hudMetaLabel: "Running",
            hudMetaValue: round.payout > 0n ? `+${formatMicrosX(0n)}` : "0×",
            showSkipFeature: true,
            amountText: banner.amountText,
            amountTone: "feature",
            outcomeSub: banner.title,
            chips: [{ text: banner.chip, tone: banner.tone }],
            canInspectLatest: false,
          });
          await waitDelay(520);
          if (skipRequestedRef.current || epoch !== sessionEpochRef.current) {
            break;
          }
        }

        const stepMode = step.inFeature
          ? step.featureKind === "reset"
            ? "hold-spin"
            : "feature"
          : "cascade";
        gridKeyRef.current += 1;
        setFrame({
          mode: stepMode,
          grid: step.grid,
          gridKey: gridKeyRef.current,
          winCells: step.winCells,
          winLines: step.winLines,
          heldCells: step.heldCells,
          featureHeldCells: step.featureHeldCells,
          lockedValues: step.lockedValues,
          changedCells: step.changedCells,
          nearMissCols: [],
          dropping: step.isReveal,
          isTrigger: false,
          hudBadge: step.hudBadge,
          hudBadgeTone: stepMode,
          hudText: step.hudText,
          hudMetaLabel: step.hudMetaLabel,
          hudMetaValue: step.hudMetaValue,
          showSkipFeature: true,
          amountText: step.amountText,
          amountTone: step.amountTone,
          outcomeSub: step.outcomeSub,
          chips: step.chips,
          canInspectLatest: false,
        });
        if (audioEnabledRef.current && step.isWin) {
          playFeatureStepChime();
        }
        await waitDelay(620);
        if (epoch !== sessionEpochRef.current) return;
      }
    } else if (audioEnabledRef.current && round.payout > 0n) {
      if (choreography.hasAnyFeature) {
        playFeatureEntryChime();
      } else {
        playWinChime(round.payout >= bigWinMicros);
      }
    }

    if (epoch !== sessionEpochRef.current) return;

    // Phase 3: Commit round & render settled frame
    const nextBalance = balanceMicrosRef.current - wagerMicros + round.payout;
    balanceMicrosRef.current = nextBalance;
    committedCountRef.current += 1;
    setBalanceMicros(nextBalance);
    setHistory((previous) => [...previous, round]);

    const settledAmountTone = choreography.hasAnyFeature
      ? "feature"
      : round.payout >= bigWinMicros
        ? "big"
        : round.payout > 0n
          ? "hit"
          : "none";

    // Check Auto-Spin stop conditions before finalizing subtitle
    let autoStopReason: string | undefined;
    let shouldContinueAuto = false;
    if (autoRemainingRef.current > 0) {
      const rules = stopRulesRef.current;
      const stopFeat = rules.stopOnFeature && round.featureEntries > 0;
      const stopBig = rules.stopOnBig && round.payout >= bigWinStopMicros;
      const stopZero = rules.stopOnZero && nextBalance <= 0n;
      const remaining = autoRemainingRef.current - 1;
      autoRemainingRef.current = remaining;
      if (stopFeat || stopBig || stopZero || remaining <= 0) {
        autoStopReason = stopFeat
          ? "Auto-Spin paused on Feature entry"
          : stopBig
            ? "Auto-Spin paused on ≥ 5× win"
            : stopZero
              ? "Auto-Spin paused at 0× balance"
              : undefined;
        autoRemainingRef.current = 0;
        setAutoRemaining(0);
        queueRef.current = [];
        nextFetchIndexRef.current = committedCountRef.current;
      } else {
        setAutoRemaining(remaining);
        shouldContinueAuto = true;
      }
    }

    setFrame({
      mode: "base",
      grid: choreography.settledGrid,
      gridKey: gridKeyRef.current,
      winCells: choreography.settledWinCells,
      winLines: choreography.settledWinLines,
      heldCells: choreography.settledHeldCells,
      featureHeldCells: choreography.settledFeatureHeldCells,
      lockedValues: choreography.settledLockedValues,
      changedCells: choreography.settledChangedCells,
      nearMissCols: [],
      dropping: false,
      isTrigger: choreography.settledIsTrigger,
      hudBadge: sourceHudLabel(source),
      hudBadgeTone: "mint",
      hudText: `Spin #${round.index + 1} settled · Cost 1×`,
      hudMetaLabel: "Seed",
      hudMetaValue: round.seedTag,
      showSkipFeature: false,
      amountText: round.payout > 0n ? `+${formatMicrosX(round.payout)}` : "0×",
      amountTone: settledAmountTone,
      outcomeSub: autoStopReason ?? choreography.settledSub,
      chips: choreography.settledChips,
      canInspectLatest: true,
    });

    spinningRef.current = false;
    setSpinning(false);

    if (shouldContinueAuto) {
      const gap = delayMs(round.payout > 0n ? 320 : 120);
      autoTimerRef.current = window.setTimeout(() => {
        autoTimerRef.current = null;
        if (epoch === sessionEpochRef.current && autoRemainingRef.current > 0) {
          void executeSpinRef.current();
        }
      }, gap);
    }
  }, [
    clearTimers,
    delayMs,
    fetchNextRound,
    sourceResolution.finalAvailable,
    stopAuto,
    waitDelay,
  ]);

  executeSpinRef.current = executeSpin;

  // Spacebar shortcut for Spin (and mid-spin snap)
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.code !== "Space" ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        return;
      }
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.tagName === "BUTTON" ||
          active.tagName === "INPUT" ||
          active.tagName === "SELECT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      void executeSpinRef.current();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSelectSource = useCallback(
    (next: PlaytestSource) => {
      if (next === activeSourceRef.current) return;
      if (next === "final" && !sourceResolution.finalAvailable) return;
      if (next === "natural" && !sourceResolution.showFrozenNatural) return;
      setSourceChoice(next);
    },
    [sourceResolution.finalAvailable, sourceResolution.showFrozenNatural],
  );

  const handleStartAuto = useCallback(
    (count: number) => {
      if (
        activeSourceRef.current === "final" &&
        !sourceResolution.finalAvailable
      ) {
        return;
      }
      if (audioEnabledRef.current) {
        unlockPlaytestAudio();
      }
      autoRemainingRef.current = count;
      setAutoRemaining(count);
      if (!spinningRef.current) {
        void executeSpinRef.current();
      }
    },
    [sourceResolution.finalAvailable],
  );

  const handleSkipFeature = useCallback(() => {
    skipRequestedRef.current = true;
    clearTimers();
  }, [clearTimers]);

  const handleToggleStopRule = useCallback((key: keyof AutoSpinStopRules) => {
    setStopRules((previous) => ({ ...previous, [key]: !previous[key] }));
  }, []);

  const handleToggleAudio = useCallback(() => {
    setAudioEnabled((previous) => {
      const next = !previous;
      if (next) {
        playAudioEnabledChime();
      }
      return next;
    });
  }, []);

  const handleChangeStartBankroll = useCallback(
    (units: number) => {
      const nextMicros = BigInt(units) * wagerMicros;
      resetSession({ nextStartBankrollMicros: nextMicros });
    },
    [resetSession],
  );

  const handleInspectSpin = useCallback((index: number) => {
    setInspectedIndex(index);
    setRailTab("inspect");
  }, []);

  const handleInspectLatest = useCallback(() => {
    const latest = committedCountRef.current - 1;
    if (latest < 0) return;
    setInspectedIndex(latest);
    setRailTab("inspect");
  }, []);

  const beaconClass =
    frame.mode === "feature"
      ? "pt-beacon is-feature"
      : frame.mode === "cascade" || frame.mode === "hold-spin"
        ? "pt-beacon is-cascade"
        : sourceResolution.finalIncomplete && activeSource === "natural-draft"
          ? "pt-beacon is-warn"
          : spinning
            ? "pt-beacon is-spinning"
            : "pt-beacon";

  const spinDisabled =
    (activeSource === "final" && !sourceResolution.finalAvailable) ||
    (activeSource === "natural" && !sourceResolution.showFrozenNatural);

  const sessionSnapshot: PlaytestSessionSnapshot = useMemo(
    () => ({
      source: activeSource,
      sourceResolution,
      sessionSeed,
      startBankrollMicros,
      balanceMicros,
      history,
      selectedRun,
      runReport,
      draft: draftValue,
      spinning,
      onChangeStartBankroll: handleChangeStartBankroll,
      onResetSession: () => resetSession(),
    }),
    [
      activeSource,
      balanceMicros,
      draftValue,
      handleChangeStartBankroll,
      history,
      resetSession,
      runReport,
      selectedRun,
      sessionSeed,
      sourceResolution,
      spinning,
      startBankrollMicros,
    ],
  );

  const draftMatchesRun =
    draftMathHash !== null &&
    runReport !== null &&
    draftMathHash === runReport.snapshotHash;
  const cabinetLayout =
    activeSource === "natural-draft" || draftMatchesRun
      ? draftValue.winRules?.layout
      : undefined;

  return (
    <div
      className="studio-playtest"
      role="region"
      aria-label="Emotiona Studio Interactive Playtest"
    >
      <div
        className="pt-cmd-strip"
        role="region"
        aria-label="Playtest controls"
      >
        <div className="pt-cmd-group">
          <span className={beaconClass} aria-hidden="true" />
          <div
            className="pt-seg-group"
            role="group"
            aria-label="Sampling source"
          >
            <button
              type="button"
              className="pt-seg-btn"
              aria-pressed={activeSource === "natural-draft"}
              onClick={() => handleSelectSource("natural-draft")}
            >
              Natural
            </button>
            {sourceResolution.showFrozenNatural && (
              <button
                type="button"
                className="pt-seg-btn is-lavender"
                aria-pressed={activeSource === "natural"}
                onClick={() => handleSelectSource("natural")}
              >
                Frozen Run · Natural
              </button>
            )}
            <button
              type="button"
              className="pt-seg-btn"
              aria-pressed={activeSource === "final"}
              disabled={!sourceResolution.finalAvailable}
              title={
                sourceResolution.finalIncomplete &&
                sourceResolution.missingPercentText
                  ? `Final Pool requires 100% coverage (${sourceResolution.missingPercentText} missing)`
                  : !selectedRun
                    ? "Generate a completed pool first"
                    : undefined
              }
              onClick={() => handleSelectSource("final")}
            >
              Final Pool
            </button>
          </div>
          {sourceResolution.runTag && (
            <span className="pt-meta-chip">
              Run <code>{sourceResolution.runTag}</code>
              {sourceResolution.expectedFinalRtpText && (
                <>
                  {" "}
                  · <strong>{sourceResolution.expectedFinalRtpText}</strong>
                </>
              )}
            </span>
          )}
          <span className="pt-meta-chip">
            Seed <code>{formatSeedChip(sessionSeed, history.length)}</code>
          </span>
          <button
            type="button"
            className="pt-mini-icon-btn"
            title="Generate a fresh deterministic session seed"
            onClick={() => resetSession({ freshSeed: true })}
          >
            New seed
          </button>
        </div>
        <div className="pt-cmd-group">
          <div
            className="pt-seg-group"
            role="group"
            aria-label="Playback speed"
          >
            {(
              [
                [1, "1×"],
                [2, "2×"],
                [0, "Turbo"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                className="pt-seg-btn"
                aria-pressed={speed === value}
                onClick={() => setSpeed(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="pt-mini-icon-btn pt-audio-btn"
            aria-pressed={audioEnabled}
            title="Toggle subtle chimes (on by default)"
            onClick={handleToggleAudio}
          >
            {audioEnabled ? "🔔 On" : "🔔 Off"}
          </button>
        </div>
      </div>

      {sourceResolution.notice && (
        <div className="pt-notice" role="status">
          <span>
            <strong>{sourceResolution.notice.headline}</strong>{" "}
            {sourceResolution.notice.body}
          </span>
          <button
            type="button"
            className="pt-mini-icon-btn"
            onClick={() => openStage(sourceResolution.notice!.actionStage)}
          >
            {sourceResolution.notice.actionLabel}
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="pt-error-banner" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="pt-mini-icon-btn"
            onClick={() => setErrorMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="pt-cockpit">
        <LiveMathCabinet
          frame={frame}
          symbols={draftValue.symbols}
          layout={cabinetLayout}
          speed={speed}
          spinDisabled={spinDisabled}
          autoDisabled={spinDisabled}
          spinning={spinning}
          autoRemaining={autoRemaining}
          stopRules={stopRules}
          onSpin={() => void executeSpin()}
          onSkipFeature={handleSkipFeature}
          onStartAuto={handleStartAuto}
          onStopAuto={() => stopAuto("Auto-Spin stopped")}
          onToggleStopRule={handleToggleStopRule}
          onInspectLatest={renderRightRail ? undefined : handleInspectLatest}
        />

        {renderRightRail ? (
          renderRightRail(sessionSnapshot)
        ) : (
          <PlaytestTelemetryRail
            snapshot={sessionSnapshot}
            naturalReference={naturalReference}
            activeTab={railTab}
            inspectedIndex={inspectedIndex}
            onSelectTab={setRailTab}
            onInspectSpin={handleInspectSpin}
          />
        )}
      </div>

      <footer className="pt-footer">
        <span>
          <strong>1× wager units</strong> · Deterministic{" "}
          <code>emotiona-playtest-v1</code> stream
        </span>
        <span>
          Exploratory playtest · Never alters generation evidence or pool
          weights
        </span>
      </footer>
    </div>
  );
}
