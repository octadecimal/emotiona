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
import { Landscape } from "../landscape";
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
import "./shell.css";

function DraftHistory<Draft>({ draft }: { draft: StudioDraft<Draft> }) {
  const history = useStudioValue(draft.history);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="studio-preview-history">
      <div className="studio-preview-actions" aria-label="Draft history">
        <button
          type="button"
          onClick={draft.undo}
          disabled={history.position === 0}
        >
          Undo
        </button>
        <button
          type="button"
          onClick={draft.redo}
          disabled={history.position + 1 === history.labels.length}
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

function DraftStatus<Draft>({ draft }: { draft: StudioDraft<Draft> }) {
  const stale = useStudioValue(draft.estimatesStale);
  const dirty = useStudioValue(draft.dirty);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      if (draft.dirty.get()) event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, dirty]);
  return (
    <footer className="studio-preview-status">
      <span>Session-only draft</span>
      <span role="status">
        {stale
          ? "Draft changed · estimates stale"
          : dirty
            ? "Draft changed"
            : ""}
      </span>
    </footer>
  );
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
      Game mode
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

const BannerArt = memo(function BannerArt() {
  return <Landscape variant="mountains" />;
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
}) {
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const [panel, setPanel] = useState<Panel | null>(() =>
    window.matchMedia("(max-width: 640px)").matches
      ? null
      : stage === "game"
        ? "inspector"
        : "math",
  );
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
  const editorProps: EditorProps<Draft> = { draft, inspect, openStage };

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
    if (!panel) return;
    draft.finishEdit();
    setPanel(null);
    panelButtons.current[panel]?.focus();
  }

  const PanelView = panel && registry.panels[panel];
  const title =
    stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";

  return (
    <main className="studio-preview">
      <header className="studio-preview-header">
        <Brand />
        <div
          className="studio-preview-actions"
          role="group"
          aria-label="Utility panels"
        >
          {panelOrder.map((id) => (
            <button
              key={id}
              ref={(element) => {
                panelButtons.current[id] = element;
              }}
              type="button"
              aria-expanded={panel === id}
              aria-controls={panel === id ? "studio-utility-panel" : undefined}
              onClick={() => {
                draft.finishEdit();
                setPanel(panel === id ? null : id);
              }}
            >
              {panels[id]}
            </button>
          ))}
        </div>
        {exitButton}
      </header>
      <nav className="studio-preview-stages" aria-label="Studio stages">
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
      <div className="studio-preview-hero">
        <BannerArt />
        <div>
          <p>{source.name}</p>
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
        </div>
        {stage === "game" && <ModeSelector draft={draft} modes={modes} />}
      </div>
      <DraftHistory draft={draft} />
      <div className="studio-preview-work" data-panel-open={panel !== null}>
        <div className="studio-preview-content">
          {!stage && (
            <p role="status">
              No preview editor is currently available. This draft is still open
              in this tab.
            </p>
          )}
          {available.map((id) => {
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
                onClick={closePanel}
              >
                ×
              </button>
            </div>
            {PanelView ? (
              <PanelView {...editorProps} />
            ) : (
              <p>{panels[panel]} is unavailable in this preview.</p>
            )}
          </aside>
        )}
      </div>
      <DraftStatus draft={draft} />
    </main>
  );
}
