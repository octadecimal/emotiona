import { memo, useMemo } from "react";
import type { ReactNode, RefObject } from "react";
import { Brand } from "../../brand";
import { useGenerationSelection } from "../../runs/selection";
import { updatePreferences } from "../../preferences";
import { PreferencesMenu } from "../../stage-kit/preferences-menu";
import { defaultDimensions } from "../../round-contract/composed";
import { activeCells, isFullLayout } from "../../round-contract/topology";
import { useStudioSelector, useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { DraftDimensionShape } from "../../model/grid-dimensions";
import {
  ChevronDownIcon,
  DraftIcon,
  LayoutWidthIcon,
  PlaytestIcon,
  RedoIcon,
  UndoIcon,
} from "../../stage-kit/icons";
import { panels, stageOrder, stages } from "../../model/registry";
import type {
  Panel,
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../../model/registry";
import { useStickyChrome } from "../../stage-kit/sticky-chrome";
import { WorkflowHelp } from "../workflow-help";
import type { Dispatch, SetStateAction } from "react";
import { PhonePanelsButton } from "./phone-panels";
import { preloadOnIntent } from "./view-slot";

function SelectedRun() {
  const selection = useGenerationSelection();
  if (!selection?.report || !selection.current) return null;
  return <p>Selected run {selection.current.id.slice(0, 8)}</p>;
}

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
    <label className="studio-preview-mode">
      <span className="studio-preview-sr-only">Game mode</span>
      <select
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

export function StudioHeader<Draft>({
  playtestOpen,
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
  stage,
  navRef,
  stageButtons,
  pending,
  history,
  draftButtonRef,
  draftMenuOpen,
  setPreferencesOpen,
  setDraftMenuOpen,
  dirty,
  conflict,
  saved,
  registeredPanels,
  panelButtons,
  panel,
  panelAvailable,
  setPanel,
  setLastPanel,
  wideLayout,
  PlaytestView,
  openPlaytest,
  panelsButtonRef,
  phoneSheetOpen,
  setPhoneSheetOpen,
  releaseVersion,
  exitButton,
}: {
  playtestOpen: boolean;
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
  stage: Stage | undefined;
  navRef: ReturnType<typeof useStickyChrome>["nav"];
  stageButtons: RefObject<Partial<Record<Stage, HTMLButtonElement | null>>>;
  pending: boolean;
  history: ReturnType<StudioDraft<Draft>["history"]["get"]>;
  draftButtonRef: RefObject<HTMLButtonElement | null>;
  draftMenuOpen: boolean;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  dirty: boolean;
  conflict: boolean;
  saved: boolean;
  registeredPanels: readonly Panel[];
  panelButtons: RefObject<Partial<Record<Panel, HTMLButtonElement | null>>>;
  panel: Panel | null;
  panelAvailable: (id: Panel) => boolean;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  setLastPanel: Dispatch<SetStateAction<Panel | null>>;
  wideLayout: boolean;
  PlaytestView: StudioRegistry<Draft>["playtest"];
  openPlaytest: (options?: PlaytestLaunchOptions) => void;
  panelsButtonRef: RefObject<HTMLButtonElement | null>;
  phoneSheetOpen: boolean;
  setPhoneSheetOpen: Dispatch<SetStateAction<boolean>>;
  releaseVersion: ReactNode;
  exitButton: ReactNode;
}) {
  return playtestOpen ? (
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
  ) : (
    <header className="studio-preview-header">
      <Brand />
      <span
        className="studio-preview-game"
        data-game-name={source.name}
        aria-hidden="true"
      />
      {!phone && (
        <nav
          className="studio-preview-stages"
          aria-label="Studio stages"
          ref={navRef}
        >
          {stageOrder.map((id) => {
            const ready = available.includes(id);
            return (
              <button
                key={id}
                ref={(element) => {
                  stageButtons.current[id] = element;
                }}
                type="button"
                data-stage={id}
                data-tour={`stage-${id}`}
                aria-current={stage === id ? "page" : undefined}
                disabled={!ready}
                {...(ready && preloadOnIntent(registry.editors[id]?.View))}
                onClick={() => openStage(id)}
              >
                {stages[id]}
                {!ready && <small> Unavailable</small>}
              </button>
            );
          })}
        </nav>
      )}
      <span className="studio-preview-spacer" aria-hidden="true" />
      {!phone && (
        <div
          className="studio-preview-actions studio-preview-ghost studio-preview-draft-group"
          role="group"
          aria-label="Draft controls"
        >
          <button
            type="button"
            className="studio-preview-icon-button"
            aria-label="Undo"
            data-tooltip="Undo"
            data-tour="draft-undo"
            disabled={pending || history.position === 0}
            onClick={draft.undo}
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            className="studio-preview-icon-button"
            aria-label="Redo"
            data-tooltip="Redo"
            disabled={pending || history.position + 1 === history.labels.length}
            onClick={draft.redo}
          >
            <RedoIcon />
          </button>
          {!sandbox && (
            <button
              ref={draftButtonRef}
              type="button"
              className="studio-preview-draft-trigger"
              aria-label="Draft and save"
              data-tooltip="Draft, save & history"
              aria-haspopup="dialog"
              aria-expanded={draftMenuOpen}
              aria-controls="studio-draft-menu"
              onClick={() => {
                setPreferencesOpen(false);
                setDraftMenuOpen((open) => !open);
              }}
            >
              {(dirty || conflict || saved) && (
                <span
                  className={`studio-preview-draft-dot${saved && !dirty && !conflict ? " saved" : ""}`}
                  aria-hidden="true"
                />
              )}
              <span className="studio-preview-draft-label">Draft</span>
              <ChevronDownIcon className="studio-preview-draft-chevron" />
              <DraftIcon className="studio-preview-draft-icon" />
              {(dirty || conflict) && (
                <span className="studio-preview-icon-dot" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}
      {!phone && (
        <div
          className="studio-preview-actions studio-preview-ghost studio-preview-panels-group"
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
              aria-expanded={panel === id}
              aria-controls={panel === id ? "studio-utility-panel" : undefined}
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
          {wideToggleAvailable && (
            <button
              type="button"
              className="studio-preview-icon-button studio-preview-width-toggle"
              aria-label="Full-width layout"
              aria-pressed={wideLayout}
              data-tooltip={
                wideLayout ? "Use centered width" : "Fit content to edges"
              }
              onClick={() => {
                updatePreferences((current) => ({
                  layoutWidth:
                    current.layoutWidth === "wide" ? "centered" : "wide",
                }));
              }}
            >
              <LayoutWidthIcon />
            </button>
          )}
        </div>
      )}
      {!phone && PlaytestView && (
        <div className="studio-preview-actions studio-preview-playtest-group">
          <button
            type="button"
            className="studio-preview-playtest-trigger"
            aria-label="Playtest"
            aria-pressed={false}
            data-tooltip="Open Interactive Playtest"
            disabled={pending}
            {...preloadOnIntent(PlaytestView)}
            onClick={() => openPlaytest()}
          >
            <span aria-hidden="true">▶</span>
            <span>Playtest</span>
          </button>
        </div>
      )}
      <div className="studio-preview-actions studio-preview-ghost studio-preview-tools">
        {phone && PlaytestView && (
          <button
            type="button"
            className="studio-preview-icon-button studio-preview-playtest-phone-trigger"
            aria-label="Playtest"
            aria-pressed={false}
            data-tooltip="Playtest"
            disabled={pending}
            {...preloadOnIntent(PlaytestView)}
            onClick={() => openPlaytest()}
          >
            <PlaytestIcon />
          </button>
        )}
        {phone && (
          <button
            ref={draftButtonRef}
            type="button"
            className="studio-preview-icon-button studio-preview-draft-phone-trigger"
            aria-label="Draft and save"
            data-tooltip="Draft, save & history"
            aria-haspopup="dialog"
            aria-expanded={draftMenuOpen}
            aria-controls="studio-draft-menu"
            onClick={() => {
              setPreferencesOpen(false);
              setDraftMenuOpen((open) => !open);
            }}
          >
            <DraftIcon />
            {(dirty || conflict) && (
              <span className="studio-preview-icon-dot" aria-hidden="true" />
            )}
          </button>
        )}
        {phone && registeredPanels.length > 0 && (
          <PhonePanelsButton
            buttonRef={panelsButtonRef}
            registry={registry}
            draft={draft}
            issuesAvailable={panelAvailable("issues")}
            disabled={pending}
            open={phoneSheetOpen}
            onOpen={() => {
              if (draft.pending.get()) return;
              draft.finishEdit();
              setDraftMenuOpen(false);
              setPreferencesOpen(false);
              setPanel(null);
              setPhoneSheetOpen(true);
            }}
          />
        )}
        {releaseVersion}
        <PreferencesMenu
          phone={phone}
          sandbox={sandbox}
          wideToggleAvailable={wideToggleAvailable}
          open={preferencesOpen}
          onOpenChange={handlePreferencesOpenChange}
        />
        {stage && registry.contextualHelp && (
          <WorkflowHelp stage={stage} pendingBlocked={!sandbox && pending} />
        )}
        {exitButton}
      </div>
    </header>
  );
}

export function StudioHero<Draft>({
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
  return (
    <div className="studio-preview-hero">
      <BannerArt />
      <div>
        <p>
          {source.name}
          {sandbox && (
            <span className="studio-tour-sandbox-pill">Tour sandbox</span>
          )}
        </p>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {registry.contextualHelp &&
          stage !== "generate" &&
          stage !== "optimize" && <SelectedRun />}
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
