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
import type {
  GuidedPlaybackTask,
  PlaybackMilestone,
} from "../playback/Playback";
import { createSessionGame } from "../session";
import { StudioNavigationContext } from "../studio-navigation";
import type { PayoutDraft } from "../targets/payout-draft";
import { Workspace } from "../workspace";
import type { GuidedRun, GuidedWorkspace } from "../workspace";
import { Guide } from "./Guide";
import { sections } from "./catalog";
import type { CardId, TourLaunch } from "./catalog";
import type { FixedCardId } from "./fixed-cards";
import {
  FixedAction,
  FixedDeficits,
  FixedPlaybackExercise,
  FixedRunChoice,
} from "./fixed-practice";
import { PlannedMixExercise } from "./PlannedMixExercise";
import { KeepingControlsHost, KeepingScene } from "./keeping/KeepingScene";
import type { KeepingCardId, KeepingControls } from "./keeping/KeepingScene";
import { VisitRecap } from "./keeping/VisitRecap";
import { ReelsScene } from "./reels/ReelsScene";
import type { ReelCardId } from "./reels/cards";
import type { SceneCard, TourScene } from "./scene";
import { SymbolsScene } from "./symbols/SymbolsScene";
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
const playbackActions = ["pause", "jump", "advance"] as const;
const cards = sections.flatMap<SceneCard<CardId>>((section) => section.cards);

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
  seeds: ["Seed 42 pays 3×"],
  buckets: ["2–5× bucket", "3× + 3×", "Full · 2/2 kept"],
  odds: ["1 in 10 draws", "1 in 100 draws"],
  "genetic-search": ["Mix", "Vary", "Estimate", "Repeat"],
} as const;

const conceptTasks = {
  seeds: {
    action: "Replay seed 42",
    result: "Seed 42 pays 3× again with the same settings.",
  },
  buckets: {
    action: "Draw another 3×",
    result: "The third 3× was discarded. The bucket is still full at 2/2 kept.",
  },
} as const;

type Concept = keyof typeof concepts;
type SampleScene = "fixed" | "symbols" | "reels" | "keeping";

function isSymbolCard(id: CardId): id is SymbolCardId {
  return belongsTo("symbols", id);
}

function isReelCard(id: CardId): id is ReelCardId {
  return belongsTo("reel-strips", id);
}

function isKeepingCard(id: CardId): id is KeepingCardId {
  return id !== "checks" && belongsTo("check-keep-share", id);
}

function belongsTo(section: Exclude<TourLaunch, "full">, id: CardId) {
  return sections.some(
    (entry) =>
      entry.id === section && entry.cards.some((card) => card.id === id),
  );
}

function isConcept(id: FixedCardId): id is Concept {
  return Object.hasOwn(concepts, id);
}

export function Sample({
  launch,
  onReturn,
}: {
  launch: TourLaunch;
  onReturn: () => void;
}) {
  const [game] = useState(() => createSessionGame("sample", "Midnight Valley"));
  const [concept, setConcept] = useState<Concept | null>("welcome");
  const [conceptResult, setConceptResult] = useState<string>();
  const [finished, setFinished] = useState(false);
  const [visibleScene, setVisibleScene] = useState<SampleScene>("fixed");
  const currentScene = useRef<SampleScene>("fixed");
  const symbols = useRef<TourScene<SymbolCardId>>(null);
  const reels = useRef<TourScene<ReelCardId>>(null);
  const keeping = useRef<TourScene<KeepingCardId>>(null);
  const [keepingControls, setKeepingControls] =
    useState<KeepingControls | null>(null);
  const [reelControls, setReelControls] = useState<HTMLDivElement | null>(null);
  const [exercise, setExercise] = useState<PayoutDraft | null>(null);
  const [milestone, setMilestone] = useState<PlaybackMilestone>();
  const [playbackControls, setPlaybackControls] =
    useState<HTMLDivElement | null>(null);
  const [playbackTask, setPlaybackTask] = useState<GuidedPlaybackTask>();
  const [comparison, setComparison] = useState<{
    signal: AbortSignal;
    revision: number;
  }>();
  const pausedDraw = useRef(0);
  const [bucketSeed, setBucketSeed] = useState<number>();
  const [practicingSwap, setPracticingSwap] = useState(false);
  const [swapControls, setSwapControls] = useState<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const [runNavHost, setRunNavHost] = useState<HTMLDivElement | null>(null);
  const navigation = useRef<GuidedWorkspace>(null);
  const plannedPayoutDraft = useRef<() => PayoutDraft | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const view = useRef<Scene>("Targets");
  const transition = useRef<ViewTransition | null>(null);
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

  function workspace() {
    const handle = navigation.current;
    if (!handle) throw new Error("The sample workspace is unavailable.");
    return handle;
  }

  function showRun(run: "short" | "optimized", milestone: PlaybackMilestone) {
    workspace().show(run, "Playback");
    setMilestone(milestone);
  }

  async function prepare(
    id: FixedCardId,
    index: number,
    signal: AbortSignal,
    retrying: boolean,
    outcome?: string,
  ) {
    signal.throwIfAborted();
    const selector = cards.find((card) => card.id === id)?.targets[index];
    if (!selector) throw new Error("The sample workspace is unavailable.");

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
    setConcept(isConcept(id) ? id : null);
    setConceptResult(isConcept(id) ? outcome : undefined);

    switch (id) {
      case "goal":
        await plan("short");
        break;
      case "plan":
      case "generate": {
        await plan("short");
        await wait(action("generate"), true);
        if (id === "plan" && outcome === undefined) {
          const original = plannedPayoutDraft.current?.();
          if (!original) throw new Error("The sample plan is unavailable.");
          signal.throwIfAborted();
          setExercise(original);
        }
        break;
      }
      case "first-fill":
        await pan(
          "Playback",
          () => {
            if (index === 0)
              workspace().startShortPlayback(
                outcome === undefined ? 0 : pausedDraw.current,
              );
            else workspace().show("short", "Playback");
          },
          signal,
        );
        if (index === 1 && outcome !== undefined) setMilestone(90_095);
        else if (index === 1 && retrying) setMilestone(pausedDraw.current);
        if (index === 2 && outcome === undefined) setMilestone(90_095);
        if (index === 3 || (index === 2 && outcome !== undefined))
          setMilestone(90_096);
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
        if (index === 0) await select("short", "Overview");
        else {
          await pan("Optimize", () => workspace().showSearch(), signal);
          await wait(".optimize-scrubber input[value='32']", true);
        }
        break;
      case "compare":
        if (index === 0) {
          await pan("Optimize", () => workspace().showSearch(), signal);
          await wait(".optimize-scrubber input[value='32']", true);
        } else if (index === 1) {
          await pan(
            "Compare",
            () => {
              setComparison((previous) => ({
                signal,
                revision: (previous?.revision ?? 0) + 1,
              }));
              workspace().show("optimized", "Compare");
            },
            signal,
          );
          await wait(".compare-summary", true);
        } else {
          const run =
            index === 3 || (index === 2 && outcome !== undefined)
              ? "short"
              : "optimized";
          await pan(
            "Playback",
            () => showRun(run, run === "short" ? 110_000 : "fill"),
            signal,
          );
        }
        break;
      case "bucket":
        await workspace().generate("reference", signal);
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
        await workspace().prepareChecks(signal);
        if (index === 0 && outcome === undefined)
          await select("short", "Checks");
        else await chooseBetterOdds(signal);
        break;
    }

    signal.throwIfAborted();
    await wait(selector);
  }

  async function skipExercise(id: CardId, index: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (isSymbolCard(id) && symbols.current?.skip)
      return symbols.current.skip(id, index, signal);
    if (isReelCard(id) && reels.current?.skip)
      return reels.current.skip(id, index, signal);
    if (isKeepingCard(id) && keeping.current?.skip)
      return keeping.current.skip(id, index, signal);

    switch (id) {
      case "seeds":
      case "buckets":
        return conceptTasks[id].result;
      case "checks":
        return chooseBetterOdds(signal);
      case "plan":
        return "100×+ draw odds: 0.030% to 0.031%. Estimate: 196,667 to 190,323 draws. Retained RTP stays at 96%.";
      case "generate":
        return generateShort(signal);
      case "first-fill":
        if (index === 0) {
          pausedDraw.current = 0;
          workspace().startShortPlayback(0);
          return "Paused at draw 0.";
        }
        if (index === 1) return "Paused at draw 90,095 with 70,000 zeros kept.";
        return "Draw 90,096 was a discarded zero. There are 70,000 zeros and 90,095 total results kept.";
      case "shortfall":
        return "The 3× bucket kept 4,154 out of 4,200, leaving 46 spots.";
      case "search":
        return startSearch(signal);
      case "compare":
        if (index === 0) return generateVariant(signal);
        return "Short run ended at draw 110,000 with 5,442 spots unfilled.";
      default:
        throw new Error("This exercise example is unavailable.");
    }
  }

  async function chooseBetterOdds(signal: AbortSignal) {
    await pan("Checks", () => workspace().show("optimized", "Checks"), signal);
    const checks = await settledElement(
      root.current,
      "[data-tour-run='optimized'] .checks-list",
      signal,
      true,
    );
    if (checks.querySelectorAll(".check-pass").length !== 5)
      throw new Error("Better odds did not pass all five checks.");
    return "Better odds passed all five checks.";
  }

  async function generateShort(signal: AbortSignal) {
    await workspace().generate("short", signal);
    return "Generated the original run with a 110,000-draw budget. Playback is paused.";
  }

  async function startSearch(signal: AbortSignal) {
    await workspace().search(signal);
    return "Generation 32 estimates the pool will fill in 100,348 draws.";
  }

  async function generateVariant(signal: AbortSignal) {
    await workspace().generate("optimized", signal);
    return "Better odds filled the same pool at draw 101,960.";
  }

  function activeScene() {
    switch (currentScene.current) {
      case "fixed":
        return { root: () => root.current, prepare, exit: exitFixed };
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
    skip: skipExercise,
    async prepare(id, index, signal, retrying, outcome) {
      signal.throwIfAborted();
      function show(next: SampleScene) {
        currentScene.current = next;
        setVisibleScene(next);
      }
      if (isSymbolCard(id)) {
        const symbolScene = symbols.current;
        if (!symbolScene) throw new Error("The Symbols sample is unavailable.");
        show("symbols");
        await symbolScene.prepare(id, index, signal, retrying, outcome);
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
        await reelScene.prepare(id, index, signal, retrying, outcome);
      } else if (isKeepingCard(id)) {
        const keepingScene = keeping.current;
        if (!keepingScene)
          throw new Error("The keeping sample is unavailable.");
        show("keeping");
        await keepingScene.prepare(id, index, signal, retrying, outcome);
      } else {
        show("fixed");
        await prepare(id, index, signal, retrying, outcome);
      }
    },
    exit: () => activeScene()?.exit(),
  };

  function exitFixed() {
    transition.current?.skipTransition();
    setMilestone(undefined);
    setExercise(null);
    setBucketSeed(undefined);
    setPracticingSwap(false);
  }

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
                  {conceptResult && (
                    <li>
                      <strong>{conceptResult}</strong>
                    </li>
                  )}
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
                      playbackTask,
                      comparison,
                      bucketSeed,
                      practicingSwap,
                      swapControls,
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
              <KeepingScene ref={keeping} controls={keepingControls} />
            </div>
          </>
        )}
        {!finished && (
          <Guide<CardId>
            launch={launch}
            sections={sections}
            scene={scene}
            extra={(id, index, attempt, controls, history) => {
              if (isKeepingCard(id) && index === 0)
                return (
                  <KeepingControlsHost
                    attempt={attempt}
                    setControls={setKeepingControls}
                  />
                );
              if (id === "share-result" && index === 2)
                return <VisitRecap history={history} />;
              if (id === "reels-reorder") return <div ref={setReelControls} />;
              if (id === "swap")
                return <div className="tour-extra" ref={setSwapControls} />;
              if (
                id === "compare" &&
                (index === 3 || (index === 2 && attempt.outcome === undefined))
              ) {
                const exercise = index === 2 ? attempt : undefined;
                return (
                  <FixedRunChoice
                    key={index}
                    attempt={exercise}
                    initial={exercise ? "optimized" : "short"}
                    show={(run) =>
                      showRun(run, run === "short" ? 110_000 : "fill")
                    }
                  />
                );
              }
              if (attempt.outcome !== undefined) return null;
              if (id === "seeds" || id === "buckets")
                return (
                  <button
                    type="button"
                    className="button button-primary tour-extra"
                    data-tour-focus=""
                    onClick={() => attempt.complete(conceptTasks[id].result)}
                  >
                    {conceptTasks[id].action}
                  </button>
                );
              if (id === "checks" && index === 0)
                return (
                  <FixedRunChoice
                    attempt={undefined}
                    initial="short"
                    focus
                    show={(run) => {
                      if (run === "optimized" && !attempt.signal.aborted)
                        void chooseBetterOdds(attempt.signal).then(
                          (message) => attempt.complete(message),
                          (error: unknown) => attempt.fail(error),
                        );
                    }}
                  />
                );
              if (id === "plan" && exercise)
                return (
                  <PlannedMixExercise
                    original={exercise}
                    controls={controls}
                    onComplete={(message) => attempt.complete(message)}
                  />
                );
              if (id === "generate")
                return (
                  <FixedAction
                    attempt={attempt}
                    label="Generate"
                    pendingLabel="Generating…"
                    run={generateShort}
                  />
                );
              const playbackAction =
                id === "first-fill" && playbackActions[index];
              if (playbackAction)
                return (
                  <FixedPlaybackExercise
                    action={playbackAction}
                    attempt={attempt}
                    recordDraw={(draw) => {
                      if (index === 0) pausedDraw.current = draw;
                    }}
                    setControls={setPlaybackControls}
                    setTask={setPlaybackTask}
                  />
                );
              if (id === "shortfall" && index === 0)
                return (
                  <FixedDeficits workspace={workspace()} attempt={attempt} />
                );
              if (id === "search" && index === 0)
                return (
                  <FixedAction
                    attempt={attempt}
                    label="Start experiment"
                    pendingLabel="Searching…"
                    run={startSearch}
                  />
                );
              if (id === "compare" && index === 0)
                return (
                  <FixedAction
                    attempt={attempt}
                    label="Generate variant"
                    pendingLabel="Generating variant…"
                    run={generateVariant}
                  />
                );
              return null;
            }}
            onSkip={onReturn}
            onFinish={finish}
          />
        )}
      </SampleNavigation>
    </div>
  );
}
