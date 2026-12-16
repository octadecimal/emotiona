import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createStudioDraft } from "./draft";
import type { StudioDraft } from "./draft";
import { availableStages, readStage } from "./registry";
import type { Stage, StudioRegistry, StudioSource } from "./registry";
import { StudioShell } from "./shell";

const routeKey = "studio-preview";
const PreviewEntry = createContext<ReactNode>(null);

export function StudioPreviewEntry() {
  return useContext(PreviewEntry);
}

interface OpenDraft<Draft> {
  source: StudioSource;
  draft: StudioDraft<Draft>;
  modes: ReturnType<StudioRegistry<Draft>["modes"]>;
  requested: Stage | undefined;
}

function openDraft<Draft>(
  registry: StudioRegistry<Draft>,
  source: StudioSource,
  requested?: Stage,
): OpenDraft<Draft> {
  const initial = registry.decode(source.input());
  const modes = registry.modes(initial);
  return {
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

function writeRoute(stage?: Stage) {
  const url = new URL(window.location.href);
  if (stage) url.searchParams.set(routeKey, stage);
  else url.searchParams.delete(routeKey);
  if (url.href !== window.location.href)
    window.history.replaceState(window.history.state, "", url);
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
    try {
      return openDraft(
        registry,
        source,
        readStage(search.get(routeKey)) ?? available[0],
      );
    } catch {
      // A retired or invalid starter cannot resume.
      return null;
    }
  });
  const [choosing, setChoosing] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [sourceError, setSourceError] = useState(false);
  const returnFocus = useRef(false);
  const exitButton = useRef<HTMLButtonElement>(null);
  const choiceHeading = useRef<HTMLHeadingElement>(null);
  const entryRef = useCallback((node: HTMLButtonElement | null) => {
    if (node && returnFocus.current) {
      returnFocus.current = false;
      node.focus();
    }
  }, []);
  const stageChanged = useCallback(
    (stage: Stage) => {
      if (!opened) return;
      remember(`${key}:stage:${opened.source.id}`, stage);
      writeRoute(stage);
    },
    [key, opened],
  );
  useEffect(() => {
    if (choosing && !opened) choiceHeading.current?.focus();
  }, [choosing, opened]);

  function start(source: StudioSource, reopen = false) {
    try {
      const requested = reopen
        ? readStage(preference(`${key}:stage:${source.id}`))
        : undefined;
      const next = openDraft(registry, source, requested);
      remember(optedInKey, "1");
      remember(sourceKey, source.id);
      setSourceError(false);
      setOpened(next);
    } catch {
      setSourceError(true);
    }
  }

  function exit() {
    remember(optedInKey, null);
    writeRoute();
    setConfirmExit(false);
    setChoosing(false);
    setSourceError(false);
    setOpened(null);
    returnFocus.current = true;
  }

  function requestExit() {
    if (opened?.draft.dirty.get()) setConfirmExit(true);
    else exit();
  }

  if (opened) {
    return (
      <>
        <StudioShell
          available={available}
          draft={opened.draft}
          registry={registry}
          source={opened.source}
          modes={opened.modes}
          requested={opened.requested}
          onStage={stageChanged}
          exitButton={
            <button ref={exitButton} type="button" onClick={requestExit}>
              Return to existing Studio
            </button>
          }
        />
        <AlertDialog.Root open={confirmExit} onOpenChange={setConfirmExit}>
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
      </>
    );
  }

  if (choosing && canEnter) {
    const recentId = preference(sourceKey);
    const recent = registry.sources.find(({ id }) => id === recentId);
    return (
      <main className="studio-preview studio-preview-start">
        <h1 ref={choiceHeading} tabIndex={-1}>
          Studio preview
        </h1>
        <p>Draft changes are session-only.</p>
        <div className="studio-preview-actions">
          {registry.sources.map((source) => (
            <button key={source.id} type="button" onClick={() => start(source)}>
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
    );
  }

  return canEnter ? (
    <PreviewEntry.Provider
      value={
        <button
          ref={entryRef}
          type="button"
          className="button button-secondary"
          onClick={() => setChoosing(true)}
        >
          Try Studio preview
        </button>
      }
    >
      {children}
    </PreviewEntry.Provider>
  ) : (
    children
  );
}
