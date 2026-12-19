import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  CSSProperties,
  FocusEvent,
  KeyboardEvent,
  PointerEvent,
  ReactNode,
  RefObject,
} from "react";
import { Landscape } from "../landscape";
import { clampShowcaseSnapshot, DEFAULT_SHOWCASE_CYCLE_MS } from "./handoff";
import type { ShowcasePlaybackSnapshot } from "./handoff";
import { symbolVectors } from "./symbol-vectors";
import "./feature-showcase.css";

export type { ShowcasePlaybackSnapshot } from "./handoff";

export type ShowcaseTourStageId =
  "game" | "targets" | "optimize" | "generate" | "export";

export interface ShowcaseSlideSpec {
  readonly index: number;
  readonly number: string;
  readonly railLabel: string;
  readonly cardTag: string;
  readonly cardPill: string;
  readonly title: string;
  readonly description: string;
  readonly tourId: ShowcaseTourStageId;
}

export const SHOWCASE_SLIDES: readonly ShowcaseSlideSpec[] = [
  {
    index: 0,
    number: "01",
    railLabel: "Reels",
    cardTag: "01 · Reels",
    cardPill: "3× Diamond · 10×",
    title: "Reels, paylines & features",
    description:
      "Build lines, ways, clusters, cascades, Free Spins & Hold & Spin.",
    tourId: "game",
  },
  {
    index: 1,
    number: "02",
    railLabel: "Targets",
    cardTag: "02 · Targets",
    cardPill: "96.00% RTP",
    title: "Live payout targets",
    description: "Tune RTP, hit rate, and tiers with auto-balancing.",
    tourId: "targets",
  },
  {
    index: 2,
    number: "03",
    railLabel: "Genetic",
    cardTag: "03 · Genetic Optimize",
    cardPill: "Gen 32 · Δ 0.04%",
    title: "Genetic math search",
    description: "Evolve unlocked parameters while locks stay fixed.",
    tourId: "optimize",
  },
  {
    index: 3,
    number: "04",
    railLabel: "Generate",
    cardTag: "04 · Generate",
    cardPill: "18.4k seeds/s",
    title: "Rust seed pool search",
    description: "Fill every payout vessel with real, diverse seeds.",
    tourId: "generate",
  },
  {
    index: 4,
    number: "05",
    railLabel: "Export",
    cardTag: "05 · Verify & Export",
    cardPill: "Verified",
    title: "Byte-verified export",
    description: "Re-verify every archive for exact client replay.",
    tourId: "export",
  },
] as const;

export interface FeatureShowcaseHeroProps {
  readonly surface: "welcome" | "sign-in";
  readonly children: ReactNode;
  readonly onTourStage?: ((tourId: ShowcaseTourStageId) => void) | undefined;
  readonly initialSnapshot?: ShowcasePlaybackSnapshot | null | undefined;
  readonly snapshotRef?:
    RefObject<(() => ShowcasePlaybackSnapshot) | null> | undefined;
  readonly onSnapshotChange?:
    ((snapshot: ShowcasePlaybackSnapshot) => void) | undefined;
  readonly cycleMs?: number | undefined;
}

const REELS_GRID: readonly (readonly string[])[] = [
  ["🍋", "⭐", "🍒", "🔔", "7️⃣"],
  ["💎", "💎", "💎", "🍋", "🍒"],
  ["🔔", "7️⃣", "⭐", "🍒", "🔔"],
];

const SEED_MATRIX_CELLS: readonly {
  readonly kind: "" | "kept" | "rare" | "scan" | "rare-scan";
  readonly delayMs?: number;
}[] = [
  { kind: "kept" },
  { kind: "scan", delayMs: 0 },
  { kind: "kept" },
  { kind: "kept" },
  { kind: "" },
  { kind: "rare-scan", delayMs: 900 },
  { kind: "kept" },
  { kind: "scan", delayMs: 420 },
  { kind: "kept" },
  { kind: "kept" },
  { kind: "scan", delayMs: 1260 },
  { kind: "" },
  { kind: "" },
  { kind: "kept" },
  { kind: "scan", delayMs: 680 },
  { kind: "kept" },
  { kind: "kept" },
  { kind: "" },
  { kind: "" },
  { kind: "rare-scan", delayMs: 1520 },
  { kind: "kept" },
  { kind: "scan", delayMs: 220 },
  { kind: "kept" },
  { kind: "scan", delayMs: 1080 },
];

type ShowcaseGeneKind = "" | "m" | "a" | "p" | "locked";

interface ShowcaseGeneCell {
  readonly kind: ShowcaseGeneKind;
  readonly mutate?: "mint-amber" | "amber-mint" | "purple-mint";
  readonly delayMs?: number;
}

const CHROMOSOME_ROWS: readonly {
  readonly label: string;
  readonly score: string;
  readonly elite?: boolean;
  readonly genes: readonly ShowcaseGeneCell[];
}[] = [
  {
    label: "Elite",
    score: "99.4",
    elite: true,
    genes: [
      { kind: "m" },
      { kind: "locked" },
      { kind: "m", mutate: "mint-amber", delayMs: 1100 },
      { kind: "m", mutate: "mint-amber", delayMs: 0 },
      { kind: "m" },
      { kind: "p", mutate: "purple-mint", delayMs: 650 },
      { kind: "locked" },
      { kind: "m", mutate: "mint-amber", delayMs: 1750 },
    ],
  },
  {
    label: "Par A",
    score: "94.1",
    genes: [
      { kind: "m", mutate: "mint-amber", delayMs: 400 },
      { kind: "locked" },
      { kind: "a", mutate: "amber-mint", delayMs: 1350 },
      { kind: "" },
      { kind: "m", mutate: "mint-amber", delayMs: 850 },
      { kind: "" },
      { kind: "locked" },
      { kind: "a", mutate: "amber-mint", delayMs: 2050 },
    ],
  },
  {
    label: "Par B",
    score: "91.8",
    genes: [
      { kind: "" },
      { kind: "locked" },
      { kind: "m", mutate: "mint-amber", delayMs: 1550 },
      { kind: "a", mutate: "amber-mint", delayMs: 250 },
      { kind: "" },
      { kind: "p", mutate: "purple-mint", delayMs: 1200 },
      { kind: "locked" },
      { kind: "m", mutate: "mint-amber", delayMs: 750 },
    ],
  },
];

const HELIX_OFFSETS = [-320, -160, 0, 160, 320, 480, 640] as const;

const HELIX_RUNGS: readonly {
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
}[] = HELIX_OFFSETS.flatMap((offset) => [
  { x: offset + 20, y1: 14.5, y2: 39.5 },
  { x: offset + 40, y1: 10.5, y2: 43.5 },
  { x: offset + 60, y1: 14.5, y2: 39.5 },
  { x: offset + 100, y1: 14.5, y2: 39.5 },
  { x: offset + 120, y1: 10.5, y2: 43.5 },
  { x: offset + 140, y1: 14.5, y2: 39.5 },
]);

const HELIX_MINT_NODES: readonly {
  readonly cx: number;
  readonly cy: number;
}[] = HELIX_OFFSETS.flatMap((offset) => [
  { cx: offset + 40, cy: 10 },
  { cx: offset + 120, cy: 44 },
]);

const HELIX_AMBER_NODES: readonly {
  readonly cx: number;
  readonly cy: number;
}[] = HELIX_OFFSETS.flatMap((offset) => [
  { cx: offset + 40, cy: 44 },
  { cx: offset + 120, cy: 10 },
]);

function LockIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

const MemoLandscape = memo(function ShowcaseLandscape() {
  return <Landscape animated />;
});

function readReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReducedMotion);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onChange);
      return () => {
        query.removeEventListener("change", onChange);
      };
    }
    return undefined;
  }, []);

  return reduced;
}

function isFocusVisibleTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  try {
    return target.matches(":focus-visible");
  } catch {
    return false;
  }
}

function cardPosition(
  index: number,
  active: number,
  prev: number | null,
): "0" | "1" | "2" | "exit" | "back" {
  const n = SHOWCASE_SLIDES.length;
  const offset = (index - active + n) % n;
  if (offset === 0) return "0";
  if (offset === 1) return "1";
  if (offset === 2) return "2";
  if (prev !== null && index === prev) return "exit";
  return "back";
}

function normalizeCycleMs(cycleMs: number | undefined): number {
  if (cycleMs === undefined || !Number.isFinite(cycleMs) || cycleMs < 2) {
    return DEFAULT_SHOWCASE_CYCLE_MS;
  }
  return Math.floor(cycleMs);
}

const SlideVisuals = memo(function SlideVisuals({
  slideIndex,
  helixIdPrefix,
}: {
  readonly slideIndex: number;
  readonly helixIdPrefix: string;
}) {
  if (slideIndex === 0) {
    return (
      <div className="showcase-reels">
        {REELS_GRID.map((row, y) =>
          row.map((icon, x) => {
            const isWin = y === 1 && x < 3;
            const cellClass = isWin ? `cell win w${x + 1}` : "cell";
            return (
              <span key={`${x}-${y}`} className={cellClass}>
                <svg viewBox="0 0 48 48">{symbolVectors[icon]}</svg>
              </span>
            );
          }),
        )}
      </div>
    );
  }

  if (slideIndex === 1) {
    return (
      <div className="showcase-targets">
        <div className="showcase-t-row">
          <span>0× Miss</span>
          <div className="showcase-t-track">
            <div
              className="showcase-t-fill rebalance"
              style={{ width: "72%" }}
            />
          </div>
          <span className="showcase-t-val amber">65.0%</span>
        </div>
        <div className="showcase-t-row">
          <span>&lt;1× Part</span>
          <div className="showcase-t-track">
            <div className="showcase-t-fill" style={{ width: "32%" }} />
          </div>
          <span className="showcase-t-val">15.0%</span>
        </div>
        <div className="showcase-t-row">
          <span>1-5×</span>
          <div className="showcase-t-track">
            <div
              className="showcase-t-fill nudge-up"
              style={{ width: "56%" }}
            />
          </div>
          <span className="showcase-t-val mint">17.0%</span>
        </div>
        <div className="showcase-t-row">
          <span>5-20×</span>
          <div className="showcase-t-track">
            <div className="showcase-t-fill" style={{ width: "24%" }} />
          </div>
          <span className="showcase-t-val">2.5%</span>
        </div>
        <div className="showcase-t-row">
          <span>20×+ Tail</span>
          <div className="showcase-t-track">
            <div className="showcase-t-fill" style={{ width: "14%" }} />
          </div>
          <span className="showcase-t-val">0.5%</span>
        </div>
      </div>
    );
  }

  if (slideIndex === 2) {
    const mintId = `${helixIdPrefix}-helix-mint`;
    const amberId = `${helixIdPrefix}-helix-amber`;
    return (
      <div className="showcase-ga">
        <div className="showcase-ga-helix">
          <svg viewBox="0 0 260 54">
            <defs>
              <linearGradient
                id={mintId}
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="0"
                x2="80"
                y2="0"
                spreadMethod="reflect"
              >
                <stop offset="0%" stopColor="#55c5eb" />
                <stop offset="50%" stopColor="#68e5ca" />
                <stop offset="100%" stopColor="#b8fff0" />
              </linearGradient>
              <linearGradient
                id={amberId}
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="0"
                x2="80"
                y2="0"
                spreadMethod="reflect"
              >
                <stop offset="0%" stopColor="#b19af3" />
                <stop offset="50%" stopColor="#ffc384" />
                <stop offset="100%" stopColor="#68e5ca" />
              </linearGradient>
            </defs>
            <g className="showcase-helix-track">
              <g stroke="#68e5ca4d" strokeWidth="1.5" strokeLinecap="round">
                {HELIX_RUNGS.map((rung) => (
                  <line
                    key={rung.x}
                    x1={rung.x}
                    y1={rung.y1}
                    x2={rung.x}
                    y2={rung.y2}
                  />
                ))}
              </g>
              <path
                className="showcase-helix-pulse"
                d="M-320 27 Q-280 -7, -240 27 T-160 27 T-80 27 T0 27 T80 27 T160 27 T240 27 T320 27 T400 27 T480 27 T560 27 T640 27 T720 27 T800 27"
                fill="none"
                stroke={`url(#${mintId})`}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                className="showcase-helix-amber"
                d="M-320 27 Q-280 61, -240 27 T-160 27 T-80 27 T0 27 T80 27 T160 27 T240 27 T320 27 T400 27 T480 27 T560 27 T640 27 T720 27 T800 27"
                fill="none"
                stroke={`url(#${amberId})`}
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.88"
              />
              <g fill="#68e5ca">
                {HELIX_MINT_NODES.map((node) => (
                  <circle key={node.cx} cx={node.cx} cy={node.cy} r="2.8" />
                ))}
              </g>
              <g fill="#ffc384">
                {HELIX_AMBER_NODES.map((node) => (
                  <circle key={node.cx} cx={node.cx} cy={node.cy} r="2.4" />
                ))}
              </g>
            </g>
          </svg>
        </div>
        <div className="showcase-ga-chromosomes">
          {CHROMOSOME_ROWS.map((row) => (
            <div
              key={row.label}
              className={
                row.elite ? "showcase-ga-row elite" : "showcase-ga-row"
              }
            >
              <span>{row.label}</span>
              <div className="showcase-ga-genes">
                {row.genes.map((gene, idx) => {
                  const classes = ["showcase-gene"];
                  if (gene.kind) classes.push(gene.kind);
                  if (gene.mutate) {
                    classes.push("mutating", `mutating-${gene.mutate}`);
                  }
                  return (
                    <span
                      key={idx}
                      className={classes.join(" ")}
                      style={
                        gene.delayMs !== undefined
                          ? { animationDelay: `${gene.delayMs}ms` }
                          : undefined
                      }
                    >
                      {gene.kind === "locked" ? <LockIcon /> : null}
                    </span>
                  );
                })}
              </div>
              <span>{row.score}</span>
            </div>
          ))}
        </div>
        <div className="showcase-ga-foot">
          <span>Pop 36 · Locks held</span>
          <svg className="showcase-ga-spark" viewBox="0 0 82 18">
            <path
              d="M2 15 C18 14, 24 9, 38 7 S62 4, 80 2"
              fill="none"
              stroke="#68e5ca38"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <path
              className="showcase-ga-spark-line"
              pathLength={100}
              d="M2 15 C18 14, 24 9, 38 7 S62 4, 80 2"
              fill="none"
              stroke="#68e5ca"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle
              className="showcase-ga-spark-dot"
              cx="80"
              cy="2"
              r="2.2"
              fill="#68e5ca"
            />
          </svg>
        </div>
      </div>
    );
  }

  if (slideIndex === 3) {
    return (
      <div className="showcase-gen">
        <div className="showcase-vessels">
          <div className="showcase-vessel sat">
            <span className="v-lbl">0×</span>
            <div className="quota-line" />
            <div className="liquid" />
          </div>
          <div className="showcase-vessel v2">
            <span className="v-lbl">&lt;1×</span>
            <div className="quota-line" />
            <div className="liquid" />
          </div>
          <div className="showcase-vessel v3">
            <span className="v-lbl">1-5×</span>
            <div className="quota-line" />
            <div className="liquid" />
          </div>
          <div className="showcase-vessel v4">
            <span className="v-lbl">5-20×</span>
            <div className="quota-line" />
            <div className="liquid" />
          </div>
          <div className="showcase-vessel v5">
            <span className="v-lbl">20×+</span>
            <div className="quota-line" />
            <div className="liquid" />
          </div>
        </div>
        <div className="showcase-seed-matrix">
          {SEED_MATRIX_CELLS.map((cell, idx) => (
            <span
              key={idx}
              className={
                cell.kind ? `showcase-sm-cell ${cell.kind}` : "showcase-sm-cell"
              }
              style={
                cell.delayMs !== undefined
                  ? { animationDelay: `${cell.delayMs}ms` }
                  : undefined
              }
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="showcase-exp">
      <div className="showcase-checks">
        <div className="showcase-chk chk-1">
          <span className="showcase-chk-l">
            <span className="showcase-chk-badge">
              <span className="showcase-chk-mark">✓</span>
            </span>
            Probability mass
          </span>
          <span className="showcase-chk-val">1.0000</span>
        </div>
        <div className="showcase-chk chk-2">
          <span className="showcase-chk-l">
            <span className="showcase-chk-badge">
              <span className="showcase-chk-mark">✓</span>
            </span>
            Pool RTP match
          </span>
          <span className="showcase-chk-val">96.00%</span>
        </div>
        <div className="showcase-chk chk-3">
          <span className="showcase-chk-l">
            <span className="showcase-chk-badge">
              <span className="showcase-chk-mark">✓</span>
            </span>
            Byte-exact replay
          </span>
          <span className="showcase-chk-val">10,000 / 10k</span>
        </div>
      </div>
      <div className="showcase-replay-strip">
        <span className="showcase-rp-step">#04812</span>
        <span className="showcase-rp-arr">→</span>
        <span className="showcase-rp-step">Base 2×</span>
        <span className="showcase-rp-arr">→</span>
        <span className="showcase-rp-step">FS +3×</span>
        <span className="showcase-rp-arr">→</span>
        <span className="showcase-rp-step total">5×</span>
      </div>
    </div>
  );
});

function FeatureShowcaseDeck({
  onTourStage,
  initialSnapshot,
  snapshotRef,
  onSnapshotChange,
  cycleMs,
}: {
  readonly onTourStage?: ((tourId: ShowcaseTourStageId) => void) | undefined;
  readonly initialSnapshot?: ShowcasePlaybackSnapshot | null | undefined;
  readonly snapshotRef?:
    RefObject<(() => ShowcasePlaybackSnapshot) | null> | undefined;
  readonly onSnapshotChange?:
    ((snapshot: ShowcasePlaybackSnapshot) => void) | undefined;
  readonly cycleMs: number;
}) {
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const tabId = (index: number) => `${baseId}-tab-${index}`;

  const restoredRef = useRef<ShowcasePlaybackSnapshot | null>(
    initialSnapshot ? clampShowcaseSnapshot(initialSnapshot, cycleMs) : null,
  );
  const initialRestored = restoredRef.current;

  const [slideState, setSlideState] = useState<{
    readonly active: number;
    readonly prev: number | null;
    readonly cycle: number;
  }>(() => ({
    active: initialRestored ? initialRestored.activeSlide : 0,
    prev: null,
    cycle: 0,
  }));
  const [progressOffsetMs, setProgressOffsetMs] = useState<number>(() =>
    initialRestored ? initialRestored.elapsedMs : 0,
  );
  const [livePolite, setLivePolite] = useState(false);
  const [userPaused, setUserPaused] = useState<boolean>(() =>
    initialRestored ? initialRestored.userPaused : false,
  );
  const [hoveredDeck, setHoveredDeck] = useState(false);
  const [hoveredRail, setHoveredRail] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);
  const [docHidden, setDocHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  const reducedMotion = useReducedMotion();

  const deckColumnRef = useRef<HTMLDivElement>(null);
  const stageRailRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const remainingMsRef = useRef<number>(
    Math.max(1, cycleMs - (initialRestored ? initialRestored.elapsedMs : 0)),
  );
  const startedAtRef = useRef<number | null>(null);
  const activeRef = useRef(slideState.active);
  const userPausedRef = useRef(userPaused);
  const onSnapshotChangeRef = useRef(onSnapshotChange);

  activeRef.current = slideState.active;
  userPausedRef.current = userPaused;
  onSnapshotChangeRef.current = onSnapshotChange;

  const getSnapshot = useCallback((): ShowcasePlaybackSnapshot => {
    const remaining =
      startedAtRef.current !== null
        ? Math.max(
            0,
            remainingMsRef.current - (Date.now() - startedAtRef.current),
          )
        : remainingMsRef.current;
    return clampShowcaseSnapshot(
      {
        activeSlide: activeRef.current,
        elapsedMs: cycleMs - remaining,
        userPaused: userPausedRef.current,
      },
      cycleMs,
    );
  }, [cycleMs]);

  useEffect(() => {
    if (!snapshotRef) return;
    snapshotRef.current = getSnapshot;
    return () => {
      if (snapshotRef.current === getSnapshot) {
        snapshotRef.current = null;
      }
    };
  }, [snapshotRef, getSnapshot]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => {
      setDocHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const paused =
    hoveredDeck ||
    hoveredRail ||
    focusedWithin ||
    userPaused ||
    docHidden ||
    reducedMotion;

  useEffect(() => {
    if (paused) {
      if (startedAtRef.current !== null) {
        remainingMsRef.current = Math.max(
          0,
          remainingMsRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
      return;
    }

    const delay = Math.max(1, remainingMsRef.current);
    startedAtRef.current = Date.now();
    const timerId = window.setTimeout(() => {
      startedAtRef.current = null;
      remainingMsRef.current = cycleMs;
      setProgressOffsetMs(0);
      setLivePolite(false);
      setSlideState((current) => ({
        active: (current.active + 1) % SHOWCASE_SLIDES.length,
        prev: current.active,
        cycle: current.cycle + 1,
      }));
    }, delay);

    return () => {
      window.clearTimeout(timerId);
      if (startedAtRef.current !== null) {
        remainingMsRef.current = Math.max(
          0,
          remainingMsRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
    };
  }, [paused, slideState.cycle, cycleMs]);

  useEffect(() => {
    onSnapshotChangeRef.current?.(getSnapshot());
  }, [slideState.active, slideState.cycle, userPaused, getSnapshot]);

  useEffect(() => {
    return () => {
      onSnapshotChangeRef.current?.(getSnapshot());
    };
  }, [getSnapshot]);

  const goToSlide = useCallback(
    (nextIndex: number, manual: boolean) => {
      const n = SHOWCASE_SLIDES.length;
      const target = ((nextIndex % n) + n) % n;
      startedAtRef.current = null;
      remainingMsRef.current = cycleMs;
      setProgressOffsetMs(0);
      setLivePolite(manual);
      setSlideState((current) => ({
        active: target,
        prev: current.active,
        cycle: current.cycle + 1,
      }));
    },
    [cycleMs],
  );

  const isInsideShowcase = useCallback((node: EventTarget | null): boolean => {
    return (
      node instanceof Node &&
      Boolean(
        deckColumnRef.current?.contains(node) ||
        stageRailRef.current?.contains(node),
      )
    );
  }, []);

  const handleFocusCapture = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      setFocusedWithin(isFocusVisibleTarget(event.target));
    },
    [],
  );

  const handleBlurCapture = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (!isInsideShowcase(event.relatedTarget)) {
        setFocusedWithin(false);
      }
    },
    [isInsideShowcase],
  );

  const handleDeckPointerEnter = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") setHoveredDeck(true);
    },
    [],
  );

  const handleDeckPointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") setHoveredDeck(false);
    },
    [],
  );

  const handleRailPointerEnter = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") setHoveredRail(true);
    },
    [],
  );

  const handleRailPointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") setHoveredRail(false);
    },
    [],
  );

  const handleTabKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
      const n = SHOWCASE_SLIDES.length;
      let target: number | null = null;
      if (event.key === "ArrowRight") target = (index + 1) % n;
      else if (event.key === "ArrowLeft") target = (index - 1 + n) % n;
      else if (event.key === "Home") target = 0;
      else if (event.key === "End") target = n - 1;
      if (target !== null) {
        event.preventDefault();
        goToSlide(target, true);
        tabRefs.current[target]?.focus();
      }
    },
    [goToSlide],
  );

  const currentSlide =
    SHOWCASE_SLIDES[slideState.active] ?? SHOWCASE_SLIDES[0]!;

  return (
    <>
      <div
        ref={deckColumnRef}
        className="showcase-deck-column"
        role="region"
        aria-roledescription="carousel"
        aria-label="Emotiona Studio feature highlights"
        data-paused={String(paused)}
        onPointerEnter={handleDeckPointerEnter}
        onPointerLeave={handleDeckPointerLeave}
        onFocusCapture={handleFocusCapture}
        onBlurCapture={handleBlurCapture}
      >
        <div className="showcase-deck-shell">
          <div className="showcase-deck-stage" aria-hidden="true">
            {SHOWCASE_SLIDES.map((slide) => (
              <div
                key={slide.index}
                className="showcase-card"
                data-index={slide.index}
                data-pos={cardPosition(
                  slide.index,
                  slideState.active,
                  slideState.prev,
                )}
                onClick={() =>
                  goToSlide(
                    slide.index === slideState.active
                      ? slideState.active + 1
                      : slide.index,
                    true,
                  )
                }
              >
                <div className="showcase-card-body">
                  <div className="showcase-card-head">
                    <span className="showcase-card-tag">
                      <span className="dot" />
                      {slide.cardTag}
                    </span>
                    <span className="showcase-card-pill">{slide.cardPill}</span>
                  </div>
                  <SlideVisuals
                    slideIndex={slide.index}
                    helixIdPrefix={baseId}
                  />
                </div>
              </div>
            ))}
          </div>

          <div
            id={panelId}
            className="showcase-caption"
            role="tabpanel"
            aria-labelledby={tabId(slideState.active)}
            aria-live={livePolite ? "polite" : "off"}
          >
            <div className="showcase-cap-top">
              <span className="showcase-cap-title">{currentSlide.title}</span>
              <div className="showcase-cap-nav">
                <button
                  type="button"
                  className="showcase-cap-btn"
                  aria-label="Pause feature showcase"
                  aria-pressed={userPaused}
                  title={userPaused ? "Resume" : "Pause"}
                  onClick={() => setUserPaused((current) => !current)}
                >
                  {userPaused ? "▶" : "⏸"}
                </button>
                <button
                  type="button"
                  className="showcase-cap-btn"
                  aria-label="Previous feature"
                  onClick={() => goToSlide(slideState.active - 1, true)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="showcase-cap-btn"
                  aria-label="Next feature"
                  onClick={() => goToSlide(slideState.active + 1, true)}
                >
                  ›
                </button>
              </div>
            </div>
            <div className="showcase-cap-desc-row">
              <p className="showcase-cap-desc">{currentSlide.description}</p>
              {onTourStage && (
                <button
                  type="button"
                  className="showcase-cap-tour"
                  data-tour-stage={currentSlide.tourId}
                  onClick={() => onTourStage(currentSlide.tourId)}
                >
                  Start tour here →
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div
        ref={stageRailRef}
        className="showcase-stage-rail"
        role="tablist"
        aria-label="Feature highlights"
        data-paused={String(paused)}
        onPointerEnter={handleRailPointerEnter}
        onPointerLeave={handleRailPointerLeave}
        onFocusCapture={handleFocusCapture}
        onBlurCapture={handleBlurCapture}
      >
        {SHOWCASE_SLIDES.map((slide) => {
          const selected = slide.index === slideState.active;
          const isRunning = selected && !reducedMotion;
          return (
            <button
              key={slide.index}
              ref={(node) => {
                tabRefs.current[slide.index] = node;
              }}
              id={tabId(slide.index)}
              type="button"
              className="showcase-stage-tab"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => goToSlide(slide.index, true)}
              onKeyDown={(event) => handleTabKeyDown(slide.index, event)}
            >
              <span className="showcase-tab-num">{slide.number}</span>
              <span className="showcase-tab-lbl">{slide.railLabel}</span>
              <span className="showcase-tab-track" aria-hidden="true">
                <span
                  key={selected ? slideState.cycle : "idle"}
                  className={
                    isRunning
                      ? "showcase-tab-fill running"
                      : "showcase-tab-fill"
                  }
                  style={
                    isRunning && progressOffsetMs > 0
                      ? { animationDelay: `-${progressOffsetMs}ms` }
                      : undefined
                  }
                />
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function FeatureShowcaseHero({
  surface,
  children,
  onTourStage,
  initialSnapshot,
  snapshotRef,
  onSnapshotChange,
  cycleMs,
}: FeatureShowcaseHeroProps) {
  const safeCycleMs = normalizeCycleMs(cycleMs);
  const frameStyle =
    safeCycleMs !== DEFAULT_SHOWCASE_CYCLE_MS
      ? ({ "--showcase-cycle-ms": `${safeCycleMs}ms` } as CSSProperties)
      : undefined;

  return (
    <section
      className="landscape-frame showcase-frame"
      data-surface={surface}
      style={frameStyle}
    >
      <MemoLandscape />
      <div className="showcase-left-slot">{children}</div>
      <FeatureShowcaseDeck
        onTourStage={onTourStage}
        initialSnapshot={initialSnapshot}
        snapshotRef={snapshotRef}
        onSnapshotChange={onSnapshotChange}
        cycleMs={safeCycleMs}
      />
    </section>
  );
}
