import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { GenerationSelectionProvider } from "../generation/selection";
import { createStudioDraft } from "./draft";
import type { StudioDraft } from "./draft";
import { availableStages, landingStage, readStage } from "./registry";
import type { Stage, StudioRegistry, StudioSource } from "./registry";
import { StudioShell } from "./shell";

const routeKey = "studio-preview";
const historyKey = "emotionaStudioPreviewDraft";
const PreviewEntry = createContext<ReactNode>(null);
const PreviewActive = createContext(false);
const PreviewViewer = createContext("");

export function StudioPreviewEntry() {
  return useContext(PreviewEntry);
}

export function useStudioPreviewActive() {
  return useContext(PreviewActive);
}

export function useStudioPreviewViewer() {
  return useContext(PreviewViewer);
}

interface OpenDraft<Draft> {
  id: string;
  source: StudioSource;
  draft: StudioDraft<Draft>;
  modes: ReturnType<StudioRegistry<Draft>["modes"]>;
  requested: Stage;
}

function openDraft<Draft>(
  registry: StudioRegistry<Draft>,
  source: StudioSource,
  requested: Stage,
): OpenDraft<Draft> {
  const initial = registry.decode(source.input());
  const modes = registry.modes(initial);
  return {
    id: crypto.randomUUID(),
    source,
    draft: createStudioDraft(initial, registry.decode, modes[0]?.id ?? ""),
    modes,
    requested,
  };
}

function preference(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Blocked browser storage leaves the preview usable in the current page.
  }
}

function writeRoute(
  stage?: Stage,
  draftId?: string,
  method: "pushState" | "replaceState" = "replaceState",
) {
  const url = new URL(window.location.href);
  const current: unknown = window.history.state;
  const state = typeof current === "object" && current ? current : {};
  const previousId = historyKey in state ? state[historyKey] : undefined;
  if (stage) url.searchParams.set(routeKey, stage);
  else url.searchParams.delete(routeKey);
  const next = { ...state, [historyKey]: draftId };
  if (
    method === "pushState" ||
    url.href !== window.location.href ||
    previousId !== draftId
  )
    window.history[method](next, "", url);
}

export function StudioPreviewHost<Draft>({
  registry,
  viewer,
  entryPath = "/",
  children,
}: {
  registry: StudioRegistry<Draft>;
  viewer: string;
  entryPath?: string;
  children: ReactNode;
}) {
  const key = `emotiona:studio-preview:${viewer}`;
  const sourceKey = `${key}:source`;
  const optedInKey = `${key}:active`;
  const available = availableStages(registry);
  const canEnter = available.length > 0 && registry.sources.length > 0;
  const stageKey = (source: StudioSource) => `${key}:stage:${source.id}`;
  const [opened, setOpened] = useState<OpenDraft<Draft> | null>(() => {
    const search = new URLSearchParams(window.location.search);
    if (
      !canEnter ||
      window.location.pathname !== entryPath ||
      !search.has(routeKey) ||
      preference(optedInKey) !== "1"
    )
      return null;
    const source = registry.sources.find(
      ({ id }) => id === preference(sourceKey),
    );
    if (!source) return null;
    const requested = landingStage(
      available,
      source.kind,
      readStage(search.get(routeKey)),
      readStage(preference(stageKey(source))),
    );
    if (!requested) return null;
    try {
      return openDraft(registry, source, requested);
    } catch {
      // A retired or invalid starter cannot resume.
      return null;
    }
  });
  const [surface, setSurface] = useState<"legacy" | "chooser" | "draft">(
    opened ? "draft" : "legacy",
  );
  const [confirmExit, setConfirmExit] = useState(false);
  const [sourceError, setSourceError] = useState(false);
  const entryButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const exitButton = useRef<HTMLButtonElement>(null);
  const choiceHeading = useRef<HTMLHeadingElement>(null);
  const stage = opened
    ? landingStage(available, opened.source.kind, opened.requested)
    : undefined;
  const draftId = opened?.id;
  const lastStageKey = opened && stageKey(opened.source);

  useLayoutEffect(() => {
    if (surface === "chooser") choiceHeading.current?.focus();
    if (surface === "legacy" && returnFocus.current) {
      returnFocus.current = false;
      entryButton.current?.focus();
    }
  }, [surface]);

  useLayoutEffect(() => {
    if (surface !== "draft" || !stage || !opened || !lastStageKey) return;
    remember(lastStageKey, stage);
    writeRoute(stage, opened.id);
  }, [surface, stage, opened, lastStageKey]);

  const onPopState = useEffectEvent((event: PopStateEvent) => {
    const url = new URL(window.location.href);
    const historyState: unknown = event.state;
    const historyDraftId =
      typeof historyState === "object" &&
      historyState &&
      historyKey in historyState
        ? historyState[historyKey]
        : undefined;
    const requested = readStage(url.searchParams.get(routeKey));
    setConfirmExit(false);
    opened?.draft.finishEdit();
    if (opened && requested && historyDraftId === opened.id) {
      setOpened({ ...opened, requested });
      setSurface("draft");
      return;
    }
    if (
      historyDraftId ||
      (url.pathname === entryPath && url.searchParams.has(routeKey))
    )
      writeRoute();
    if (surface !== "legacy") {
      returnFocus.current = true;
      setSurface("legacy");
    }
  });

  useEffect(() => {
    if (!canEnter && !draftId) return;
    const onPop = (event: PopStateEvent) => onPopState(event);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [canEnter, draftId]);

  function start(source: StudioSource, reopen = false) {
    const requested = landingStage(
      available,
      source.kind,
      undefined,
      reopen ? readStage(preference(stageKey(source))) : undefined,
    );
    if (!requested) return;
    try {
      const next = openDraft(registry, source, requested);
      remember(optedInKey, "1");
      remember(sourceKey, source.id);
      writeRoute(requested, next.id, "pushState");
      setSourceError(false);
      setOpened(next);
      setSurface("draft");
    } catch {
      setSourceError(true);
    }
  }

  function enter() {
    if (opened) {
      writeRoute(stage ?? opened.requested, opened.id, "pushState");
      setSurface("draft");
    } else {
      setSurface("chooser");
    }
  }

  function exit() {
    remember(optedInKey, null);
    writeRoute();
    setConfirmExit(false);
    setSurface("legacy");
    setSourceError(false);
    setOpened(null);
    returnFocus.current = true;
  }

  function requestExit() {
    opened?.draft.finishEdit();
    if (opened && (opened.draft.dirty.get() || opened.draft.pending.get()))
      setConfirmExit(true);
    else exit();
  }

  const recentId = surface === "chooser" ? preference(sourceKey) : null;
  const recent = registry.sources.find(({ id }) => id === recentId);
  const showDraft = surface === "draft";

  return (
    <>
      <PreviewEntry.Provider
        value={
          (canEnter || opened) && (
            <button
              ref={entryButton}
              type="button"
              className="button button-secondary"
              onClick={enter}
            >
              Try Studio preview
            </button>
          )
        }
      >
        <div hidden={surface !== "legacy"} inert={surface !== "legacy"}>
          <PreviewActive.Provider
            value={surface !== "legacy" || opened !== null}
          >
            {children}
          </PreviewActive.Provider>
        </div>
      </PreviewEntry.Provider>
      {opened && (
        <div hidden={!showDraft} inert={!showDraft}>
          <GenerationSelectionProvider key={viewer} owner={viewer}>
            <PreviewViewer.Provider value={viewer}>
              <StudioShell
                available={available}
                draft={opened.draft}
                registry={registry}
                source={opened.source}
                modes={opened.modes}
                stage={stage}
                visible={showDraft}
                onStage={(requested) => {
                  if (requested === stage) return;
                  writeRoute(requested, opened.id, "pushState");
                  setOpened({ ...opened, requested });
                }}
                exitButton={
                  <button ref={exitButton} type="button" onClick={requestExit}>
                    Return to existing Studio
                  </button>
                }
              />
            </PreviewViewer.Provider>
          </GenerationSelectionProvider>
          <AlertDialog.Root
            open={showDraft && confirmExit}
            onOpenChange={setConfirmExit}
          >
            <AlertDialog.Portal>
              <AlertDialog.Overlay className="dialog-overlay" />
              <AlertDialog.Content
                className="dialog-card"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  exitButton.current?.focus();
                }}
              >
                <AlertDialog.Title className="dialog-title">
                  Discard session-only changes?
                </AlertDialog.Title>
                <AlertDialog.Description className="dialog-description">
                  Returning to the existing Studio clears the draft changes in
                  this tab.
                </AlertDialog.Description>
                <div className="dialog-actions">
                  <AlertDialog.Cancel className="button button-secondary">
                    Cancel
                  </AlertDialog.Cancel>
                  <AlertDialog.Action
                    className="button button-danger"
                    onClick={exit}
                  >
                    Discard and return
                  </AlertDialog.Action>
                </div>
              </AlertDialog.Content>
            </AlertDialog.Portal>
          </AlertDialog.Root>
        </div>
      )}

      {surface === "chooser" && (
        <main className="studio-preview studio-preview-start">
          <h1 ref={choiceHeading} tabIndex={-1}>
            Studio preview
          </h1>
          <p>Draft changes are session-only.</p>
          <div className="studio-preview-actions">
            {registry.sources.map((source) => (
              <button
                key={source.id}
                type="button"
                onClick={() => start(source)}
              >
                {source.label}
              </button>
            ))}
            {recent && (
              <button type="button" onClick={() => start(recent, true)}>
                Reopen draft
              </button>
            )}
          </div>
          {recent && (
            <p>Reopening restores the last stage using the starting draft.</p>
          )}
          {sourceError && (
            <p role="alert">This starting draft could not be validated.</p>
          )}
          <button type="button" onClick={exit}>
            Return to existing Studio
          </button>
        </main>
      )}
    </>
  );
}
