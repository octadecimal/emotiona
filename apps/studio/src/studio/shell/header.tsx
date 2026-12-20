import { useMemo } from "react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { Brand } from "../../brand";
import mark from "../../emotiona.svg?no-inline";
import { useGenerationSelection } from "../../runs/selection";
import { PreferencesMenu } from "../../stage-kit/preferences-menu";
import { defaultDimensions } from "../../round-contract/composed";
import { activeCells, isFullLayout } from "../../round-contract/topology";
import { useStudioSelector, useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { DraftDimensionShape } from "../../model/grid-dimensions";
import { panels, stageOrder, stages } from "../../model/registry";
import type {
  Panel,
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../../model/registry";
import { WorkflowHelp } from "../workflow-help";
import { AccountMenu } from "./account-menu";
import type { ShellAccountActions } from "./account-menu";
import {
  ShellDownIcon,
  ShellPlayIcon,
  ShellRedoIcon,
  ShellUndoIcon,
} from "./icons";
import { preloadOnIntent } from "./view-slot";

function describeDraftGrid(value: unknown): string {
  if (typeof value !== "object" || value === null) return "5×3";
  const shape = value as DraftDimensionShape;
  const dims =
    shape.dimensions &&
    typeof shape.dimensions.reels === "number" &&
    typeof shape.dimensions.rows === "number"
      ? shape.dimensions
      : defaultDimensions;
  const base = `${dims.reels}×${dims.rows}`;
  const layout = shape.winRules?.layout;
  if (!layout || isFullLayout(layout, dims)) {
    return base;
  }
  const active = activeCells(layout).length;
  const total = dims.reels * dims.rows;
  return `${base} · ${active}/${total} active`;
}

function PlaytestGameTag<Draft>({
  draft,
  name,
}: {
  draft: StudioDraft<Draft>;
  name: string;
}) {
  const gridTag = useStudioSelector(draft.revision, ({ value }) =>
    describeDraftGrid(value),
  );
  return (
    <span className="studio-playtest-game-tag">
      {name} · {gridTag}
    </span>
  );
}

function ModeSelector<Draft>({
  draft,
  registry,
  fallbackModes,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  fallbackModes?: readonly { id: string; label: string }[];
}) {
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const liveModes = useMemo(
    () => registry.modes(draftValue),
    [registry, draftValue],
  );
  const modes = liveModes.length > 0 ? liveModes : (fallbackModes ?? []);
  const storedMode = useStudioValue(draft.mode);
  const pending = useStudioValue(draft.pending);
  if (modes.length === 0) return null;
  const effectiveMode = modes.some(({ id }) => id === storedMode)
    ? storedMode
    : (modes[0]?.id ?? storedMode);
  return (
    <label className="studio-shell-mode">
      <span className="studio-preview-sr-only">Game mode</span>
      <select
        className="ui-field studio-shell-mode-select"
        value={effectiveMode}
        disabled={pending || modes.length <= 1}
        onChange={(event) => {
          if (draft.pending.get()) return;
          draft.finishEdit();
          draft.setMode(event.currentTarget.value);
        }}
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

export function PlaytestHeader<Draft>({
  draft,
  source,
  phone,
  available,
  registry,
  openStage,
  sandbox,
  wideToggleAvailable,
  preferencesOpen,
  handlePreferencesOpenChange,
  playtestBack,
  closePlaytest,
  playtestReturnLabel,
}: {
  draft: StudioDraft<Draft>;
  source: StudioSource;
  phone: boolean;
  available: readonly Stage[];
  registry: StudioRegistry<Draft>;
  openStage: (next: Stage) => void;
  sandbox: boolean;
  wideToggleAvailable: boolean;
  preferencesOpen: boolean;
  handlePreferencesOpenChange: (open: boolean) => void;
  playtestBack: RefObject<HTMLButtonElement | null>;
  closePlaytest: () => void;
  playtestReturnLabel: string;
}) {
  return (
    <header className="studio-preview-header studio-playtest-shell-header">
      <div className="studio-playtest-brand-row">
        <Brand />
        <PlaytestGameTag draft={draft} name={source.name} />
      </div>
      {!phone && (
        <nav className="studio-playtest-stage-pills" aria-label="Studio stages">
          {stageOrder.map((id) => {
            const ready = available.includes(id);
            return (
              <button
                key={id}
                type="button"
                className="studio-playtest-stage-pill"
                data-stage={id}
                data-tour={`stage-${id}`}
                disabled={!ready}
                {...(ready && preloadOnIntent(registry.editors[id]?.View))}
                onClick={() => openStage(id)}
              >
                {stages[id]}
              </button>
            );
          })}
          <button
            type="button"
            className="studio-playtest-stage-pill active-playtest"
            aria-current="page"
            aria-pressed={true}
          >
            ▶ Playtest
          </button>
        </nav>
      )}
      <div className="studio-playtest-header-actions">
        <PreferencesMenu
          phone={phone}
          sandbox={sandbox}
          wideToggleAvailable={wideToggleAvailable}
          open={preferencesOpen}
          onOpenChange={handlePreferencesOpenChange}
          className="studio-playtest-prefs-trigger"
        />
        <button
          ref={playtestBack}
          type="button"
          className="studio-playtest-back-btn"
          data-tour="playtest-back"
          onClick={closePlaytest}
        >
          ← Back to {playtestReturnLabel}
        </button>
      </div>
    </header>
  );
}

export function DesktopTopBar<Draft>({
  draft,
  source,
  registry,
  stage,
  sandbox,
  pending,
  estimatesStale,
  history,
  saveLabel,
  saveAttention,
  gameButtonRef,
  accountButtonRef,
  gameMenuOpen,
  setGameMenuOpen,
  accountMenuOpen,
  setAccountMenuOpen,
  setPreferencesOpen,
  registeredPanels,
  panelButtons,
  panel,
  panelAvailable,
  setPanel,
  setLastPanel,
  PlaytestView,
  openPlaytest,
  account,
  releaseVersion,
  onRequestSignOut,
}: {
  draft: StudioDraft<Draft>;
  source: StudioSource;
  registry: StudioRegistry<Draft>;
  stage: Stage | undefined;
  sandbox: boolean;
  pending: boolean;
  estimatesStale: boolean;
  history: ReturnType<StudioDraft<Draft>["history"]["get"]>;
  saveLabel: string;
  saveAttention: boolean;
  gameButtonRef: RefObject<HTMLButtonElement | null>;
  accountButtonRef: RefObject<HTMLButtonElement | null>;
  gameMenuOpen: boolean;
  setGameMenuOpen: Dispatch<SetStateAction<boolean>>;
  accountMenuOpen: boolean;
  setAccountMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
  registeredPanels: readonly Panel[];
  panelButtons: RefObject<Partial<Record<Panel, HTMLButtonElement | null>>>;
  panel: Panel | null;
  panelAvailable: (id: Panel) => boolean;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  setLastPanel: Dispatch<SetStateAction<Panel | null>>;
  PlaytestView: StudioRegistry<Draft>["playtest"];
  openPlaytest: (options?: PlaytestLaunchOptions) => void;
  account: ShellAccountActions | undefined;
  releaseVersion: ReactNode;
  onRequestSignOut: () => void;
}) {
  return (
    <header className="studio-shell-top">
      <div className="studio-shell-brand">
        <img src={mark} alt="" width={22} height={22} aria-hidden="true" />
        <span>Emotiona</span>
      </div>
      <div className="studio-shell-sep" aria-hidden="true" />
      <button
        ref={gameButtonRef}
        type="button"
        className={`studio-shell-gsw${gameMenuOpen ? " is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={gameMenuOpen}
        aria-controls="studio-game-menu"
        onClick={() => {
          setAccountMenuOpen(false);
          setPreferencesOpen(false);
          setGameMenuOpen((open) => !open);
        }}
      >
        <span className="studio-shell-gsw-name">{source.name}</span>
        <ShellDownIcon size={14} />
      </button>
      <span
        className={`ui-chip studio-shell-save-chip${saveAttention ? " ui-chip-attention" : ""}`}
      >
        <span className="ui-dot" aria-hidden="true" />
        <span>{saveLabel}</span>
      </span>
      {pending && (
        <span className="ui-chip ui-chip-attention studio-shell-save-chip">
          <span className="ui-dot" aria-hidden="true" />
          <span>Unapplied changes</span>
        </span>
      )}
      {estimatesStale && (
        <span className="ui-chip ui-chip-attention studio-shell-save-chip">
          <span className="ui-dot" aria-hidden="true" />
          <span>Estimates stale</span>
        </span>
      )}
      <div className="studio-shell-sp" />
      <div
        className="studio-shell-top-group"
        role="group"
        aria-label="Draft controls"
      >
        <button
          type="button"
          className="button button-icon"
          aria-label="Undo"
          title="Undo"
          data-tour="draft-undo"
          disabled={pending || history.position === 0}
          onClick={draft.undo}
        >
          <ShellUndoIcon size={18} />
        </button>
        <button
          type="button"
          className="button button-icon"
          aria-label="Redo"
          title="Redo"
          disabled={pending || history.position + 1 === history.labels.length}
          onClick={draft.redo}
        >
          <ShellRedoIcon size={18} />
        </button>
      </div>
      {registeredPanels.length > 0 && (
        <>
          <div className="studio-shell-sep" aria-hidden="true" />
          <div
            className="studio-shell-top-group"
            role="group"
            aria-label="Utility panels"
          >
            {registeredPanels.map((id) => (
              <button
                key={id}
                ref={(element) => {
                  panelButtons.current[id] = element;
                }}
                type="button"
                className={`button studio-shell-panel-btn${panel === id ? " is-active" : ""}`}
                aria-expanded={panel === id}
                aria-controls={
                  panel === id ? "studio-utility-panel" : undefined
                }
                disabled={pending || !panelAvailable(id)}
                onClick={() => {
                  if (draft.pending.get()) return;
                  draft.finishEdit();
                  const next = panel === id ? null : id;
                  setPanel(next);
                  if (next) setLastPanel(next);
                }}
              >
                {panels[id]}
              </button>
            ))}
          </div>
        </>
      )}
      {PlaytestView && (
        <button
          type="button"
          className="button button-secondary studio-shell-playtest-btn"
          aria-label="Playtest"
          disabled={pending}
          {...preloadOnIntent(PlaytestView)}
          onClick={() => openPlaytest()}
        >
          <ShellPlayIcon size={14} />
          <span>Playtest</span>
        </button>
      )}
      {stage && registry.contextualHelp && (
        <WorkflowHelp
          stage={stage}
          phone={false}
          pendingBlocked={!sandbox && pending}
        />
      )}
      <AccountMenu
        account={account}
        releaseVersion={releaseVersion}
        open={accountMenuOpen}
        triggerRef={accountButtonRef}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setGameMenuOpen(false);
            setPreferencesOpen(false);
          }
          setAccountMenuOpen(nextOpen);
        }}
        onRequestSignOut={onRequestSignOut}
      />
    </header>
  );
}

export function StageHeader<Draft>({
  draft,
  registry,
  source,
  sandbox,
  heading,
  title,
  stage,
  modes,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  sandbox: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  title: string;
  stage: Stage | undefined;
  modes: readonly { id: string; label: string }[] | undefined;
}) {
  useStudioValue(draft.revision);
  const selection = useGenerationSelection();
  const baseSubtitle = stage
    ? (registry.stageSubtitle?.(draft, source, stage) ?? source.name)
    : source.name;
  const runSuffix =
    registry.contextualHelp &&
    stage !== "generate" &&
    stage !== "optimize" &&
    selection?.report &&
    selection.current
      ? ` · Selected run ${selection.current.id.slice(0, 8)}`
      : "";

  return (
    <div className="studio-shell-shead">
      <div className="studio-shell-shead-title">
        <div className="studio-shell-shead-row">
          <h1 ref={heading} tabIndex={-1} className="ui-title">
            {title}
          </h1>
          {sandbox && <span className="ui-chip">Tour sandbox</span>}
        </div>
        <div className="studio-shell-shead-sub">
          {baseSubtitle}
          {runSuffix}
        </div>
      </div>
      {stage === "game" && (
        <ModeSelector
          draft={draft}
          registry={registry}
          {...(modes !== undefined && { fallbackModes: modes })}
        />
      )}
    </div>
  );
}
