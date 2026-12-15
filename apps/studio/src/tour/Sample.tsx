import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import { Brand } from "../brand";
import { Landscape } from "../landscape";
import type { PlaybackMilestone } from "../playback/Playback";
import { createSessionGame } from "../session";
import { StudioNavigationContext } from "../studio-navigation";
import type { PayoutDraft } from "../targets/payout-draft";
import { Workspace } from "../workspace";
import type { GuidedRun, GuidedWorkspace } from "../workspace";
import { Guide } from "./Guide";
import {
  checksCard,
  conceptSections,
  fixedCards,
  fixedExample,
} from "./fixed-cards";
import type { FixedCardId } from "./fixed-cards";
import {
  KeepingScene,
  keepingCards,
  useKeepingReplayControls,
} from "./keeping/KeepingScene";
import type { KeepingCardId } from "./keeping/KeepingScene";
import { ReelsScene } from "./reels/ReelsScene";
import { reelCards } from "./reels/cards";
import type { ReelCardId } from "./reels/cards";
import type { TourScene } from "./scene";
import { SymbolsScene } from "./symbols/SymbolsScene";
import { symbolCards } from "./symbols/cards";
import type { SymbolCardId } from "./symbols/cards";
import "./motion.css";

const tabOrder = [
  "Overview",
  "Playback",
  "Buckets",
  "Optimize",
  "Compare",
  "Checks",
] as const;
type Scene = (typeof tabOrder)[number] | "Targets";

function settledElement(
  root: HTMLElement | null,
  selector: string,
  signal: AbortSignal,
  stopOnError = false,
): Promise<HTMLElement> {
  return new Promise((resolve, reject) => {
    let frame: number;
    let previous: DOMRect | undefined;
    let previousElement: HTMLElement | undefined;
    const limit = performance.now() + 15_000;
    function abort() {
      cancelAnimationFrame(frame);
      reject(new DOMException("Sample closed.", "AbortError"));
    }
    function check(now: number) {
      const element = root?.querySelector<HTMLElement>(selector);
      const rect = element?.getBoundingClientRect();
      const stable =
        previous &&
        rect &&
        element === previousElement &&
        rect.x === previous.x &&
        rect.y === previous.y &&
        rect.width === previous.width &&
        rect.height === previous.height;
      const error =
        stopOnError &&
        root?.querySelector<HTMLElement>("[role='alert']")?.innerText;
      if (element && rect && rect.width > 0 && rect.height > 0 && stable) {
        signal.removeEventListener("abort", abort);
        resolve(element);
      } else if (error || now >= limit) {
        signal.removeEventListener("abort", abort);
        reject(
          new Error(error || "This part of the sample took too long to load."),
        );
      } else {
        previous = rect;
        previousElement = element ?? undefined;
        frame = requestAnimationFrame(check);
      }
    }
    if (signal.aborted) abort();
    else {
      signal.addEventListener("abort", abort, { once: true });
      frame = requestAnimationFrame(check);
    }
  });
}

function visibleObstruction(element: HTMLElement | null) {
  if (!element) return 0;
  const { position, visibility } = getComputedStyle(element);
  return (position === "sticky" || position === "fixed") &&
    visibility === "visible"
    ? element.getBoundingClientRect().height
    : 0;
}

function SampleNavigation({
  children,
  finished,
  header,
  runNavHost,
}: {
  children: ReactNode;
  finished: boolean;
  header: RefObject<HTMLElement | null>;
  runNavHost: HTMLElement | null;
}) {
  const [stickyHeight, setStickyHeight] = useState(0);

  useLayoutEffect(() => {
    const element = header.current;
    if (!element || !finished) return;
    const measure = () => setStickyHeight(visibleObstruction(element));
    measure();
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    resize?.observe(element);
    return () => resize?.disconnect();
  }, [finished, header]);

  return (
    <StudioNavigationContext.Provider value={{ runNavHost, stickyHeight }}>
      {children}
    </StudioNavigationContext.Provider>
  );
}

const concepts = {
  welcome: ["10 spins", "3 pay"],
  pool: ["1 credit played", "3 credits paid"],
  workflow: ["Plan", "Draw", "Check"],
  seeds: ["Seed 42 pays 3×", "Seed 42 pays 3× again"],
  buckets: ["2–5× bucket", "3× + 3×", "Full"],
  odds: ["1 in 10 draws", "1 in 100 draws"],
  "genetic-search": ["Mix", "Vary", "Estimate", "Repeat"],
} as const;

type Concept = keyof typeof concepts;
type CardId = FixedCardId | SymbolCardId | ReelCardId | KeepingCardId;
type SampleScene = "fixed" | "symbols" | "reels" | "keeping";

const sections = [
  ...conceptSections,
  {
    label: "Midnight Valley",
    cards: [
      ...fixedExample,
      ...symbolCards,
      ...reelCards,
      checksCard,
      ...keepingCards,
    ],
  },
];

function isSymbolCard(id: CardId): id is SymbolCardId {
  return symbolCards.some((card) => card.id === id);
}

function isReelCard(id: CardId): id is ReelCardId {
  return reelCards.some((card) => card.id === id);
}

function isKeepingCard(id: CardId): id is KeepingCardId {
  return keepingCards.some((card) => card.id === id);
}

function isConcept(id: FixedCardId): id is Concept {
  return Object.hasOwn(concepts, id);
}

export function Sample({ onReturn }: { onReturn: () => void }) {
  const [game] = useState(() => createSessionGame("sample", "Midnight Valley"));
  const [concept, setConcept] = useState<Concept | null>("welcome");
  const [finished, setFinished] = useState(false);
  const [visibleScene, setVisibleScene] = useState<SampleScene>("fixed");
  const currentScene = useRef<SampleScene>("fixed");
  const symbols = useRef<TourScene<SymbolCardId>>(null);
  const reels = useRef<TourScene<ReelCardId>>(null);
  const keeping = useRef<TourScene<KeepingCardId>>(null);
  const { host, extra } = useKeepingReplayControls();
  const [reelControls, setReelControls] = useState<HTMLDivElement | null>(null);
  const [exercise, setExercise] = useState<PayoutDraft | null>(null);
  const [milestone, setMilestone] = useState<PlaybackMilestone>();
  const [playbackControls, setPlaybackControls] =
    useState<HTMLDivElement | null>(null);
  const [searchPhase, setSearchPhase] = useState<"hold" | "play" | "best">(
    "hold",
  );
  const [bucketSeed, setBucketSeed] = useState<number>();
  const [practicingSwap, setPracticingSwap] = useState(false);
  const [swapControls, setSwapControls] = useState<HTMLDivElement | null>(null);
  const [runChoice, setRunChoice] = useState<"short" | "optimized">(
    "optimized",
  );
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const [runNavHost, setRunNavHost] = useState<HTMLDivElement | null>(null);
  const navigation = useRef<GuidedWorkspace>(null);
  const plannedPayoutDraft = useRef<() => PayoutDraft | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const view = useRef<Scene>("Targets");
  const transition = useRef<ViewTransition | null>(null);
  const preparing = useRef<AbortSignal>(null);
  const pendingRun = useRef<Promise<void> | null>(null);
  const target = useCallback(
    (selector: string) =>
      root.current?.querySelector<HTMLElement>(selector) ?? null,
    [],
  );

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    return () => transition.current?.skipTransition();
  }, []);

  useEffect(() => {
    if (!finished) return;
    // Joyride releases its focus trap when the final tooltip unmounts.
    function revealChecks() {
      if (document.activeElement !== returnButton.current) return;
      const checks = target(".checks-header");
      if (!checks) return;
      const offset = visibleObstruction(header.current) + 8;
      const top = checks.getBoundingClientRect().top;
      if (top < offset)
        window.scrollTo({ top: scrollY + top - offset, behavior: "instant" });
    }
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "instant" });
      returnButton.current?.focus({ preventScroll: true });
      revealChecks();
    });
    window.addEventListener("resize", revealChecks);
    return () => {
      window.removeEventListener("resize", revealChecks);
      cancelAnimationFrame(frame);
    };
  }, [finished, target]);

  function pan(destination: Scene, update: () => void, signal: AbortSignal) {
    signal.throwIfAborted();
    const from =
      view.current === "Targets" ? -1 : tabOrder.indexOf(view.current);
    const to = destination === "Targets" ? -1 : tabOrder.indexOf(destination);
    view.current = destination;
    if (
      from < 0 ||
      to < 0 ||
      from === to ||
      !document.startViewTransition ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      update();
      return Promise.resolve();
    }

    const phone = matchMedia("(max-width: 640px)").matches;
    const adjacent = Math.abs(to - from) === 1;
    const duration = phone ? (adjacent ? 420 : 490) : adjacent ? 510 : 620;
    const html = document.documentElement;
    html.classList.add("tour-panning");
    html.style.setProperty("--tour-pan-time", `${duration}ms`);
    html.style.setProperty("--tour-pan-in", to > from ? "100vw" : "-100vw");
    html.style.setProperty("--tour-pan-out", to > from ? "-100vw" : "100vw");
    const motion = document.startViewTransition(() => {
      if (root.current && !signal.aborted) flushSync(update);
    });
    transition.current = motion;
    return motion.finished.finally(() => {
      if (transition.current === motion) {
        transition.current = null;
        html.classList.remove("tour-panning");
        html.style.removeProperty("--tour-pan-time");
        html.style.removeProperty("--tour-pan-in");
        html.style.removeProperty("--tour-pan-out");
      }
    });
  }

  function pausePlayback() {
    target(".playback-toggle[data-tour-playing='true']")?.click();
  }

  async function prepare(
    id: FixedCardId,
    index: number,
    signal: AbortSignal,
    retrying: boolean,
  ) {
    signal.throwIfAborted();
    preparing.current = signal;
    const selector = fixedCards.find((card) => card.id === id)?.targets[index];
    if (!selector) throw new Error("The sample workspace is unavailable.");
    function workspace() {
      const handle = navigation.current;
      if (!handle) throw new Error("The sample workspace is unavailable.");
      return handle;
    }

    const wait = (query: string, stopOnError = false) =>
      settledElement(root.current, query, signal, stopOnError);
    const action = (name: string) => `[data-tour-action='${name}']:enabled`;
    const click = async (query: string) => {
      const button = await wait(query);
      signal.throwIfAborted();
      button.click();
    };
    const retry = async (name: string) => {
      if (retrying && target(action(name))) await click(action(name));
    };
    const select = (
      run: GuidedRun,
      destination: Exclude<Scene, "Optimize" | "Targets">,
    ) => pan(destination, () => workspace().show(run, destination), signal);
    const plan = async (run: "short" | "reference") => {
      await pan("Targets", () => workspace().plan(run), signal);
      await wait(
        `[data-tour='budget'] input[value='${run === "short" ? 110_000 : 500_000}']`,
      );
      await retry("retry-plan");
    };
    const generate = async (run: GuidedRun) => {
      if (workspace().hasRun(run)) return;
      const button = run === "optimized" ? "generate-variant" : "generate";
      if (run === "optimized") {
        await pan("Optimize", () => workspace().resumeSearch(), signal);
        await retry("retry-search");
        await wait(".optimize-scrubber input[value='32']", !retrying);
      } else await plan(run);
      await wait(action(button), !retrying);
      await click(action(button));
      await wait(`[data-tour-run='${run}'] .playback`, true);
      await pendingRun.current;
      signal.throwIfAborted();
    };

    setConcept(isConcept(id) ? id : null);
    pausePlayback();
    setMilestone(undefined);

    switch (id) {
      case "goal":
        await plan("short");
        break;
      case "plan": {
        await plan("short");
        await wait(action("generate"), true);
        const original = plannedPayoutDraft.current?.();
        if (!original) throw new Error("The sample plan is unavailable.");
        signal.throwIfAborted();
        setExercise(original);
        break;
      }
      case "first-fill":
        await generate("short");
        await select("short", "Playback");
        setMilestone([0, 90_095, 90_096][index]);
        break;
      case "shortfall":
        if (index === 0) await select("short", "Overview");
        else
          await pan(
            "Buckets",
            () => workspace().inspect("short", 3, "All"),
            signal,
          );
        break;
      case "search":
        setSearchPhase(index === 0 ? "hold" : "best");
        await pan("Optimize", () => workspace().resumeSearch(), signal);
        await retry("retry-search");
        if (index === 1)
          await wait(".optimize-scrubber input[value='32']", true);
        await wait(selector, true);
        break;
      case "compare":
        if (index === 0) {
          setSearchPhase("best");
          await generate("optimized");
          await select("optimized", "Playback");
          setMilestone("fill");
        } else if (index === 1) {
          await select("optimized", "Compare");
          await retry("retry-compare");
          await wait(".compare-summary", true);
        } else {
          setRunChoice("optimized");
          await select("optimized", "Playback");
          setMilestone("fill");
        }
        break;
      case "bucket":
        await generate("reference");
        if (index === 3) {
          setBucketSeed(undefined);
          await pan(
            "Playback",
            () => workspace().replayReference(50_430),
            signal,
          );
        } else {
          setBucketSeed(index === 2 ? 50_430 : undefined);
          await pan(
            "Buckets",
            () =>
              workspace().inspect(
                "reference",
                8,
                index === 1 ? "Discarded" : index === 2 ? "Retained" : "All",
              ),
            signal,
          );
        }
        break;
      case "swap":
        setPracticingSwap(true);
        await pan(
          "Buckets",
          () => workspace().show("reference", "Buckets"),
          signal,
        );
        break;
      case "checks":
        await select(index === 0 ? "short" : "optimized", "Checks");
        break;
    }

    signal.throwIfAborted();
    await wait(selector);
  }

  function ready(id: CardId, index: number) {
    if (id === "search" && index === 0) setSearchPhase("play");
    if (
      id === "first-fill" &&
      index === 0 &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      target(".playback-toggle[data-tour-playing='false']")?.click();
    }
  }

  const fixed: TourScene<FixedCardId> = {
    root: () => root.current,
    prepare,
    exit() {
      transition.current?.skipTransition();
      pausePlayback();
      setExercise(null);
      setBucketSeed(undefined);
      setPracticingSwap(false);
      setMilestone(undefined);
    },
  };

  function activeScene() {
    switch (currentScene.current) {
      case "fixed":
        return fixed;
      case "symbols":
        return symbols.current;
      case "reels":
        return reels.current;
      case "keeping":
        return keeping.current;
    }
  }

  const scene: TourScene<CardId> = {
    root: () => activeScene()?.root() ?? null,
    async prepare(id, index, signal, retrying) {
      signal.throwIfAborted();
      function show(next: SampleScene) {
        currentScene.current = next;
        setVisibleScene(next);
      }
      if (isSymbolCard(id)) {
        const symbolScene = symbols.current;
        if (!symbolScene) throw new Error("The Symbols sample is unavailable.");
        show("symbols");
        await symbolScene.prepare(id, index, signal, retrying);
        signal.throwIfAborted();
        // Keep the grid above the highlighted award after viewing the forecast.
        if (id === "symbols-forecast" && index === 1)
          symbolScene
            .root()
            ?.querySelector("[data-symbol-tour-target='seed']")
            ?.scrollIntoView({ block: "start", behavior: "instant" });
      } else if (isReelCard(id)) {
        const reelScene = reels.current;
        if (!reelScene) throw new Error("The reel sample is unavailable.");
        show("reels");
        await reelScene.prepare(id, index, signal, retrying);
      } else if (isKeepingCard(id)) {
        const keepingScene = keeping.current;
        if (!keepingScene)
          throw new Error("The keeping sample is unavailable.");
        show("keeping");
        await keepingScene.prepare(id, index, signal, retrying);
      } else {
        show("fixed");
        await fixed.prepare(id, index, signal, retrying);
      }
    },
    exit: () => activeScene()?.exit(),
  };

  function finish() {
    navigation.current?.show("optimized", "Checks");
    setVisibleScene("fixed");
    setFinished(true);
  }

  return (
    <div className={finished ? "guided-sample" : "guided-sample guiding"}>
      <header className="studio-header" ref={header} inert={!finished}>
        <div className="studio-container header-content sample-header">
          <Brand />
          {!concept && <span className="sample-name">Midnight Valley</span>}
          {finished && (
            <button
              type="button"
              className="button button-secondary"
              ref={returnButton}
              onClick={onReturn}
            >
              Return to studio
            </button>
          )}
        </div>
        {finished && (
          <p className="studio-container sample-reminder">
            Export anything you want to keep before returning. The sample clears
            when you return, reload or close this page. Look for Help or choose
            Explore Solar Ridge on Welcome to keep practicing.
          </p>
        )}
        <div
          className="studio-container sample-run-nav-host"
          ref={setRunNavHost}
        />
      </header>
      <SampleNavigation
        finished={finished}
        header={header}
        runNavHost={runNavHost}
      >
        <div ref={root} hidden={visibleScene !== "fixed"} inert={!finished}>
          {concept && (
            <section className="studio-container">
              <div className="landscape-frame tour-intro">
                <Landscape />
                <ul
                  className="tour-concept"
                  aria-label="Example"
                  data-tour-concept={concept}
                >
                  {concepts[concept].map((example, index) => (
                    <li key={example}>
                      {index > 0 && concept !== "seeds" && (
                        <span aria-hidden="true">→</span>
                      )}
                      <strong>{example}</strong>
                    </li>
                  ))}
                  {concept === "welcome" && (
                    <li className="tour-spin-dots" aria-hidden="true">
                      {Array.from({ length: 10 }, (_, index) => (
                        <i
                          key={index}
                          data-win={index === 1 || index === 4 || index === 8}
                        />
                      ))}
                    </li>
                  )}
                </ul>
              </div>
            </section>
          )}
          <div hidden={concept !== null}>
            <Workspace
              game={game}
              actions={undefined}
              guide={
                finished
                  ? undefined
                  : {
                      navigation,
                      plannedPayoutDraft,
                      milestone,
                      playbackControls,
                      searchPhase,
                      bucketSeed,
                      practicingSwap,
                      swapControls,
                      commitRun(destination, commit) {
                        const signal = preparing.current;
                        if (signal && !signal.aborted)
                          pendingRun.current = pan(destination, commit, signal);
                      },
                    }
              }
            />
          </div>
        </div>
        {!finished && (
          <>
            <div
              className="studio-container"
              hidden={visibleScene !== "symbols"}
              inert
            >
              <SymbolsScene ref={symbols} />
            </div>
            <div
              className="studio-container"
              hidden={visibleScene !== "reels"}
              inert
            >
              <ReelsScene ref={reels} controlsHost={reelControls} />
            </div>
            <div
              className="studio-container"
              hidden={visibleScene !== "keeping"}
              inert
            >
              <KeepingScene ref={keeping} replayControlsHost={host} />
            </div>
          </>
        )}
        {!finished && (
          <Guide<CardId>
            sections={sections}
            scene={scene}
            exercise={exercise}
            extra={(id, index) => {
              const replay = extra(id, index);
              if (replay) return replay;
              if (id === "reels-reorder") return <div ref={setReelControls} />;
              if (id === "first-fill" && index === 0)
                return <div className="tour-extra" ref={setPlaybackControls} />;
              if (id === "swap")
                return <div className="tour-extra" ref={setSwapControls} />;
              if (id === "compare" && index === 2) {
                return (
                  <label className="tour-extra tour-run-choice">
                    <span>Run</span>
                    <select
                      value={runChoice}
                      onChange={(event) => {
                        const run = event.currentTarget.value;
                        if (run !== "short" && run !== "optimized") return;
                        setRunChoice(run);
                        navigation.current?.show(run, "Playback");
                        setMilestone(run === "short" ? 110_000 : "fill");
                      }}
                    >
                      <option value="optimized">
                        Better odds · 110,000 draws
                      </option>
                      <option value="short">Short run · 110,000 draws</option>
                    </select>
                  </label>
                );
              }
              return null;
            }}
            ready={ready}
            onSkip={onReturn}
            onFinish={finish}
          />
        )}
      </SampleNavigation>
    </div>
  );
}
