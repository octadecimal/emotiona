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
import type { PlaybackMilestone } from "../playback/Playback";
import { createSessionGame } from "../session";
import { StudioNavigationContext } from "../studio-navigation";
import type { PayoutDraft } from "../targets/payout-draft";
import { Workspace } from "../workspace";
import type { GuidedWorkspace } from "../workspace";
import { Guide } from "./Guide";
import { placeTourTarget } from "./position";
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

export function Sample({ onReturn }: { onReturn: () => void }) {
  const [game] = useState(() => createSessionGame("sample", "Midnight Valley"));
  const [finished, setFinished] = useState(false);
  const [exercise, setExercise] = useState<PayoutDraft | null>(null);
  const [milestone, setMilestone] = useState<PlaybackMilestone>();
  const [searchPhase, setSearchPhase] = useState<"hold" | "play" | "best">(
    "hold",
  );
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const [runNavHost, setRunNavHost] = useState<HTMLDivElement | null>(null);
  const navigation = useRef<GuidedWorkspace>(null);
  const plannedPayoutDraft = useRef<() => PayoutDraft | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const scene = useRef<Scene>("Targets");
  const transition = useRef<ViewTransition | null>(null);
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
      returnButton.current?.focus({ preventScroll: true });
      revealChecks();
    });
    window.addEventListener("resize", revealChecks);
    return () => {
      window.removeEventListener("resize", revealChecks);
      cancelAnimationFrame(frame);
    };
  }, [finished, target]);

  function pan(destination: Scene, update: () => void) {
    const from =
      scene.current === "Targets" ? -1 : tabOrder.indexOf(scene.current);
    const to = destination === "Targets" ? -1 : tabOrder.indexOf(destination);
    scene.current = destination;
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
      if (root.current) flushSync(update);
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

  async function prepare(
    index: number,
    replaying: boolean,
    signal: AbortSignal,
    selector: string,
  ) {
    const workspace = navigation.current;
    if (!workspace) throw new Error("The sample workspace is unavailable.");
    const wait = (selector: string, stopOnError = false) =>
      settledElement(root.current, selector, signal, stopOnError);
    const action = (name: string) => `[data-tour-action='${name}']:enabled`;
    const click = async (selector: string) => (await wait(selector)).click();
    const select = (
      run: number,
      view: Exclude<Scene, "Optimize" | "Targets">,
    ) => pan(view, () => workspace.show(run, view));
    const generate = async (
      run: number,
      destination: "Playback" | "Overview",
      button = "generate",
    ) => {
      if (workspace.hasRun(run)) await select(run, destination);
      else {
        await click(action(button));
        await wait(selector, true);
        await pendingRun.current;
      }
    };

    setMilestone(undefined);
    switch (index) {
      case 0:
      case 1:
        scene.current = "Targets";
        workspace.planInitial();
        if (index === 1) {
          if (target(action("retry-plan"))) await click(action("retry-plan"));
          await wait(action("generate"), true);
          const original = plannedPayoutDraft.current?.();
          if (!original) throw new Error("The sample plan is unavailable.");
          setExercise(original);
        }
        break;
      case 2:
        await generate(0, "Playback");
        break;
      case 3:
        await select(0, "Playback");
        break;
      case 4:
        await select(0, "Overview");
        break;
      case 5:
        if (replaying) {
          if (scene.current === "Buckets") {
            const replay = await wait("[data-tour-replay='50430']");
            await pan("Playback", () => replay.click());
          }
        } else if (scene.current !== "Buckets") {
          const bucket = target("[data-tour-bucket='8']");
          await pan("Buckets", () => {
            if (bucket) bucket.click();
            else workspace.inspect();
          });
          await wait("[data-tour-replay='50430']");
        }
        break;
      case 6:
        if (
          scene.current !== "Targets" ||
          !target("[data-tour='budget'] input[value='110000']")
        ) {
          await pan("Targets", () => workspace.planTight());
        }
        if (target(action("retry-plan"))) await click(action("retry-plan"));
        await wait(action("generate"), true);
        break;
      case 7:
        await generate(1, "Overview");
        break;
      case 8:
      case 9:
        setSearchPhase(index === 8 ? "hold" : "best");
        if (scene.current !== "Optimize") {
          const experiment = target(action("experiment"));
          await pan("Optimize", () => {
            if (experiment) experiment.click();
            else workspace.resumeSearch();
          });
        }
        if (target(action("retry-search"))) await click(action("retry-search"));
        await wait(
          index === 8
            ? ".optimize-chart"
            : ".optimize-scrubber input[value='32']",
          true,
        );
        break;
      case 10:
        await generate(2, "Playback", "generate-variant");
        break;
      case 11:
        await select(2, "Compare");
        if (target(action("retry-compare")))
          await click(action("retry-compare"));
        await wait(".compare-summary", true);
        break;
      case 12:
        await select(2, "Checks");
        break;
    }
    const item = await wait(selector);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      placeTourTarget(item, visibleObstruction(header.current));
      await wait(selector);
    }
  }

  function ready(index: number) {
    if (index === 2) setMilestone("divergence");
    if (index === 3 || index === 10) setMilestone("fill");
    if (index === 8) setSearchPhase("play");
  }

  return (
    <div
      ref={root}
      className={finished ? "guided-sample" : "guided-sample guiding"}
    >
      <header className="studio-header" ref={header}>
        <div className="studio-container header-content sample-header">
          <Brand />
          <span className="sample-name">Midnight Valley</span>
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
            when you return, reload or close this page.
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
                  searchPhase,
                  commitRun(destination, commit) {
                    pendingRun.current = pan(destination, commit);
                  },
                }
          }
        />
        {!finished && (
          <Guide
            exercise={exercise}
            prepare={prepare}
            ready={ready}
            target={target}
            onSkip={onReturn}
            onFinish={() => setFinished(true)}
          />
        )}
      </SampleNavigation>
    </div>
  );
}
