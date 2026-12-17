import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Brand } from "../brand";
import { useGenerationSelection } from "../generation/selection";
import { useStudioValue } from "./draft";
import type { StudioDraft, StudioSelection } from "./draft";
import { panelOrder, panels, stageOrder, stages } from "./registry";
import type {
  EditorProps,
  Panel,
  Stage,
  StudioRegistry,
  StudioSource,
} from "./registry";
import { useStickyChrome } from "./sticky-chrome";
import { WorkflowHelp } from "./workflow-help";
import "./shell.css";

function DraftHistory<Draft>({ draft }: { draft: StudioDraft<Draft> }) {
  const history = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="studio-preview-history">
      <div
        className="studio-preview-actions studio-preview-ghost"
        aria-label="Draft history"
      >
        <button
          type="button"
          onClick={draft.undo}
          disabled={pending || history.position === 0}
        >
          Undo
        </button>
        <button
          type="button"
          onClick={draft.redo}
          disabled={pending || history.position + 1 === history.labels.length}
        >
          Redo
        </button>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="studio-draft-history"
          onClick={() => setExpanded(!expanded)}
        >
          History
        </button>
      </div>
      <ol
        id="studio-draft-history"
        aria-label="Draft revisions"
        hidden={!expanded}
      >
        {history.labels.map((label, index) => (
          <li
            key={index}
            aria-current={index === history.position ? "step" : undefined}
          >
            {label}
            {index > history.position ? " (undone)" : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

function DraftStatus<Draft>({
  draft,
  saved,
}: {
  draft: StudioDraft<Draft>;
  saved: boolean;
}) {
  const stale = useStudioValue(draft.estimatesStale);
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  useEffect(() => {
    if (!dirty && !pending) return;
    function warn(event: BeforeUnloadEvent) {
      if (draft.dirty.get() || draft.pending.get()) event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, dirty, pending]);
  const saveStatus = dirty
    ? "Unsaved changes"
    : saved && (pending ? "Applied changes saved" : "All changes saved");
  return (
    <footer className="studio-preview-status">
      <span>{saved ? "Saved game" : "Session-only draft"}</span>
      <div className="studio-preview-actions" role="status">
        {saveStatus && <span>{saveStatus}</span>}
        {stale && <span>Estimates stale</span>}
        {pending && <span>Unapplied inspector changes</span>}
      </div>
    </footer>
  );
}

function SelectedRun() {
  const selection = useGenerationSelection();
  if (!selection?.report || !selection.current) return null;
  return <p>Selected run {selection.current.id.slice(0, 8)}</p>;
}

function ModeSelector<Draft>({
  draft,
  modes,
}: {
  draft: StudioDraft<Draft>;
  modes: readonly { id: string; label: string }[];
}) {
  const mode = useStudioValue(draft.mode);
  if (modes.length === 0) return null;
  return (
    <label className="studio-preview-mode">
      <span className="studio-preview-sr-only">Game mode</span>
      <select
        value={mode}
        onChange={(event) => draft.setMode(event.currentTarget.value)}
      >
        {modes.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

const bannerStars = Array.from({ length: 60 }, (_, i) => ({
  cx: (i * 73) % 460,
  cy: (i * i * 17) % 70,
}));

const bannerRidges = [
  { fill: "#385b68", stroke: "#a0cbbe" },
  { fill: "#244150", stroke: "#6ba5ad" },
  { fill: "#172d3d", stroke: "#467786" },
].map(({ fill, stroke }, i) => {
  let d = "M0 96";
  for (let j = 0; j <= 92; j += 1) {
    const y =
      49 +
      i * 14 +
      Math.sin(j * 0.14 + i) * 12 +
      Math.sin(j * 0.34 + i * 4) * 6 +
      Math.cos(j * 1.7) * 2;
    d += ` L${j * 5} ${y.toFixed(2)}`;
  }
  return { d: `${d} V94Z`, fill, stroke };
});

const BannerArt = memo(function BannerArt() {
  return (
    <svg
      className="studio-preview-hero-art"
      viewBox="0 0 460 90"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bannerStars.map((star, index) => (
        <circle key={index} cx={star.cx} cy={star.cy} r="0.8" fill="#97dfce" />
      ))}
      {bannerRidges.map((ridge, index) => (
        <path key={index} d={ridge.d} fill={ridge.fill} stroke={ridge.stroke} />
      ))}
    </svg>
  );
});

export function StudioShell<Draft>({
  available,
  draft,
  registry,
  source,
  modes,
  stage,
  visible,
  onStage,
  exitButton,
  savedHistory,
  saved = false,
}: {
  available: readonly Stage[];
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  modes: readonly { id: string; label: string }[];
  stage: Stage | undefined;
  visible: boolean;
  onStage: (stage: Stage) => void;
  exitButton: ReactNode;
  savedHistory?: ReactNode;
  saved?: boolean;
}) {
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const pending = useStudioValue(draft.pending);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const [panel, setPanel] = useState<Panel | null>(() =>
    window.matchMedia("(max-width: 640px)").matches
      ? null
      : stage === "game" || !registry.panels.math
        ? "inspector"
        : "math",
  );
  const sticky = useStickyChrome(visible, stage);
  const heading = useRef<HTMLHeadingElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const panelButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );
  const openStage = useCallback(
    (next: Stage) => {
      if (!available.includes(next)) return;
      draft.finishEdit();
      onStage(next);
    },
    [available, draft, onStage],
  );
  const inspect = useCallback(
    (selected: StudioSelection) => {
      if (draft.pending.get()) return;
      draft.select(selected);
      setPanel("inspector");
      if (
        panel === "inspector" &&
        window.matchMedia("(max-width: 640px)").matches
      )
        panelHeading.current?.focus();
    },
    [draft, panel],
  );
  const editorProps: EditorProps<Draft> = {
    draft,
    stage,
    available,
    inspect,
    openStage,
  };

  useLayoutEffect(() => {
    if (!visible) return;
    draft.finishEdit();
    heading.current?.focus();
  }, [draft, stage, visible]);
  useLayoutEffect(() => {
    if (panel && window.matchMedia("(max-width: 640px)").matches)
      panelHeading.current?.focus();
  }, [panel]);
  useEffect(() => {
    if (!stage) return;
    setVisited((previous) =>
      previous.includes(stage) ? previous : [...previous, stage],
    );
  }, [stage]);

  function closePanel() {
    if (!panel || draft.pending.get()) return;
    draft.finishEdit();
    setPanel(null);
    panelButtons.current[panel]?.focus();
  }

  const panelAvailable = (id: Panel) =>
    registry.panelCapabilities?.[id]?.every((capability) =>
      registry.capabilities.has(capability),
    ) ?? true;
  const PanelView = panel && registry.panels[panel];
  const title =
    stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";

  return (
    <main className="studio-preview">
      <div className="studio-preview-chrome-slot" ref={sticky.slot}>
        <div
          className="studio-preview-chrome"
          ref={sticky.chrome}
          data-condensed={sticky.condensed}
        >
          <header className="studio-preview-header">
            <Brand />
            <span
              className="studio-preview-game"
              data-game-name={source.name}
              aria-hidden="true"
            />
            <div
              className="studio-preview-actions studio-preview-ghost"
              role="group"
              aria-label="Utility panels"
            >
              {panelOrder
                .filter((id) => registry.panels[id])
                .map((id) => (
                  <button
                    key={id}
                    ref={(element) => {
                      panelButtons.current[id] = element;
                    }}
                    type="button"
                    aria-expanded={panel === id}
                    aria-controls={
                      panel === id ? "studio-utility-panel" : undefined
                    }
                    disabled={pending || !panelAvailable(id)}
                    onClick={() => {
                      if (draft.pending.get()) return;
                      draft.finishEdit();
                      setPanel(panel === id ? null : id);
                    }}
                  >
                    {panels[id]}
                  </button>
                ))}
            </div>
            <div className="studio-preview-actions studio-preview-ghost">
              {stage && registry.contextualHelp && (
                <WorkflowHelp stage={stage} />
              )}
              {exitButton}
            </div>
          </header>
          <nav
            className="studio-preview-stages"
            aria-label="Studio stages"
            ref={sticky.nav}
          >
            {stageOrder.map((id) => {
              const ready = available.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={stage === id ? "page" : undefined}
                  disabled={!ready}
                  onClick={() => openStage(id)}
                >
                  {stages[id]}
                  {!ready && <small>Unavailable</small>}
                </button>
              );
            })}
          </nav>
        </div>
      </div>
      <div className="studio-preview-hero">
        <BannerArt />
        <div>
          <p>{source.name}</p>
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {registry.contextualHelp && <SelectedRun />}
        </div>
        {stage === "game" && <ModeSelector draft={draft} modes={modes} />}
      </div>
      <div className="studio-preview-toolbar">
        <DraftHistory draft={draft} />
        {savedHistory}
      </div>
      {pendingStage && pendingStage !== stage && (
        <div className="studio-preview-card studio-preview-notice">
          {available.includes(pendingStage) ? (
            <p role="status">
              Return to {stages[pendingStage]} to finish the unapplied edit.
            </p>
          ) : (
            <>
              <p role="status">
                {stages[pendingStage]} is unavailable. Discard the unapplied
                input to continue with the last valid draft.
              </p>
              <button
                type="button"
                onClick={() => {
                  draft.discardPending();
                  heading.current?.focus();
                }}
              >
                Discard unapplied {stages[pendingStage]} input
              </button>
            </>
          )}
        </div>
      )}
      <div className="studio-preview-work" data-panel-open={panel !== null}>
        <div className="studio-preview-content">
          {!stage && (
            <p role="status">
              No preview editor is currently available. This draft is still open
              in this tab.
            </p>
          )}
          {/* Keep visited editors' unapplied input through capability rollback. */}
          {stageOrder.map((id) => {
            const View = registry.editors[id]?.View;
            return (
              View &&
              (id === stage || visited.includes(id)) && (
                <Activity key={id} mode={id === stage ? "visible" : "hidden"}>
                  <section aria-label={stages[id]}>
                    <View {...editorProps} />
                  </section>
                </Activity>
              )
            );
          })}
          {registry.contextualHelp &&
            stage === "game" &&
            available.includes("targets") && (
              <div className="studio-preview-actions studio-preview-next">
                <button
                  type="button"
                  className="studio-preview-primary"
                  onClick={() => openStage("targets")}
                >
                  Continue to Targets
                </button>
              </div>
            )}
        </div>
        {panel && (
          <aside
            id="studio-utility-panel"
            aria-label={panels[panel]}
            className="studio-preview-card studio-preview-panel"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.defaultPrevented)
                closePanel();
            }}
          >
            <div className="studio-preview-panel-header">
              <h2 ref={panelHeading} tabIndex={-1}>
                {panels[panel]}
              </h2>
              <button
                type="button"
                aria-label={`Close ${panels[panel]}`}
                disabled={pending}
                onClick={closePanel}
              >
                ×
              </button>
            </div>
            {PanelView && panelAvailable(panel) ? null : (
              <p>{panels[panel]} is unavailable in this preview.</p>
            )}
            {PanelView && (
              <div
                hidden={!panelAvailable(panel)}
                inert={!panelAvailable(panel)}
              >
                <PanelView {...editorProps} />
              </div>
            )}
          </aside>
        )}
      </div>
      <DraftStatus draft={draft} saved={saved} />
    </main>
  );
}
