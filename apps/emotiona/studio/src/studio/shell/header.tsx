import { SelectField } from "@slotbench/ui/field";
import { dotClassName, chipClassName, Chip } from "@slotbench/ui/chip";
import { buttonClassName, Button, IconButton } from "@slotbench/ui/button";
import { useLayoutEffect, useMemo, useState } from "react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { useGenerationSelection } from "../../runs/selection";
import { defaultDimensions } from "../../round-contract/composed";
import { activeCells, isFullLayout } from "../../round-contract/topology";
import { useStudioSelector, useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import type { DraftDimensionShape } from "../../model/grid-dimensions";
import type {
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../../model/registry";
import { WorkflowHelp } from "../workflow-help";
import { pendingTourBlockedMessage, useStageActionState } from "./actions";
import { AccountMenu } from "./account-menu";
import type { ShellAccountActions } from "./account-menu";
import {
  ShellDownIcon,
  ShellPlayIcon,
  ShellRedoIcon,
  ShellShareIcon,
  ShellUndoIcon,
} from "./icons";
import { preloadOnIntent } from "./view-slot";
import { StudioHome } from "./studio-home";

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

export function PlaytestGameTag<Draft>({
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
    <span className="studio-playtest-game-tag studio-preview-sr-only">
      {name} · {gridTag}
    </span>
  );
}

/** Narrowest stage header that fits two or three mode segments. */
const segmentHeaderWidths: Partial<Record<number, number>> = {
  2: 720,
  3: 840,
};

export function ModeSelector<Draft>({
  draft,
  registry,
  fallbackModes,
  header,
  phone,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  fallbackModes?: readonly { id: string; label: string }[];
  header: HTMLDivElement | null;
  phone: boolean;
}) {
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const liveModes = useMemo(
    () => registry.modes(draftValue),
    [registry, draftValue],
  );
  const modes = liveModes.length > 0 ? liveModes : (fallbackModes ?? []);
  const storedMode = useStudioValue(draft.mode);
  const pending = useStudioValue(draft.pending);
  const segmentWidth =
    !phone && modes.every(({ label }) => label.length <= 14)
      ? segmentHeaderWidths[modes.length]
      : undefined;
  // Only the answer is stored, so resizing re-renders when it changes.
  const [fits, setFits] = useState(false);
  // Measured before paint, so the select never flashes ahead of the segments.
  useLayoutEffect(() => {
    if (
      !header ||
      segmentWidth === undefined ||
      typeof ResizeObserver === "undefined"
    )
      return;
    const measure = () =>
      setFits(header.getBoundingClientRect().width >= segmentWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [header, segmentWidth]);
  if (modes.length === 0 || (!phone && modes.length === 1)) return null;
  const effectiveMode = modes.some(({ id }) => id === storedMode)
    ? storedMode
    : (modes[0]?.id ?? storedMode);
  const changeMode = (next: string) => {
    if (draft.pending.get()) return;
    draft.finishEdit();
    draft.setMode(next);
  };
  const visibleLabel = !phone && (
    <span className="studio-shell-mode-label" aria-hidden="true">
      Mode
    </span>
  );
  if (segmentWidth !== undefined && fits) {
    return (
      <div className="studio-shell-mode">
        {visibleLabel}
        <SegmentedRadioGroup
          ariaLabel="Game mode"
          value={effectiveMode}
          options={modes.map(({ id, label }) => ({
            value: id,
            label,
            disabled: pending,
          }))}
          onChange={changeMode}
        />
      </div>
    );
  }
  return (
    <label className="studio-shell-mode">
      {phone ? (
        <span className="studio-preview-sr-only">Game mode</span>
      ) : (
        visibleLabel
      )}
      <SelectField
        className="studio-shell-mode-select"
        aria-label="Game mode"
        value={effectiveMode}
        disabled={pending || modes.length <= 1}
        onChange={(event) => changeMode(event.currentTarget.value)}
      >
        {modes.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </SelectField>
    </label>
  );
}

export function DesktopTopBar<Draft>({
  draft,
  source,
  registry,
  stage,
  activeSectionId,
  sandbox,
  pending,
  estimatesStale,
  history,
  saveLabel,
  saveAttention,
  jumpButton,
  gameButtonRef,
  accountButtonRef,
  gameMenuOpen,
  setGameMenuOpen,
  accountMenuOpen,
  setAccountMenuOpen,
  setPreferencesOpen,
  reopenInspector,
  shareButtonRef,
  onShare,
  PlaytestView,
  playtestToggle,
  openPlaytest,
  account,
  releaseVersion,
  onRequestSignOut,
  onGoToWelcome,
}: {
  draft: StudioDraft<Draft>;
  source: StudioSource;
  registry: StudioRegistry<Draft>;
  stage: Stage | undefined;
  activeSectionId: string;
  sandbox: boolean;
  pending: boolean;
  estimatesStale: boolean;
  history: ReturnType<StudioDraft<Draft>["history"]["get"]>;
  saveLabel: string;
  saveAttention: boolean;
  jumpButton: ReactNode;
  gameButtonRef: RefObject<HTMLButtonElement | null>;
  accountButtonRef: RefObject<HTMLButtonElement | null>;
  gameMenuOpen: boolean;
  setGameMenuOpen: Dispatch<SetStateAction<boolean>>;
  accountMenuOpen: boolean;
  setAccountMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
  reopenInspector: ReactNode;
  shareButtonRef: RefObject<HTMLButtonElement | null>;
  /** Absent where the draft can't be saved, such as the tour sandbox. */
  onShare: (() => void) | undefined;
  playtestToggle: RefObject<HTMLButtonElement | null>;
  PlaytestView: StudioRegistry<Draft>["playtest"];
  openPlaytest: (options?: PlaytestLaunchOptions) => void;
  account: ShellAccountActions | undefined;
  releaseVersion: ReactNode;
  onRequestSignOut: () => void;
  onGoToWelcome: ((trigger: HTMLButtonElement) => void) | undefined;
}) {
  const pendingEdit = useStudioValue(draft.pendingEdit);
  return (
    <header className="studio-shell-top">
      <StudioHome onGoToWelcome={onGoToWelcome} />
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
        className={chipClassName({
          variant: saveAttention ? "attention" : "neutral",
          className: "studio-shell-save-chip",
        })}
      >
        <span className={dotClassName()} aria-hidden="true" />
        <span>{saveLabel}</span>
      </span>
      {pending && (
        <Chip variant="attention" className="studio-shell-save-chip">
          <span className={dotClassName()} aria-hidden="true" />
          <span>Unapplied changes</span>
        </Chip>
      )}
      {estimatesStale && (
        <Chip variant="attention" className="studio-shell-save-chip">
          <span className={dotClassName()} aria-hidden="true" />
          <span>Estimates stale</span>
        </Chip>
      )}
      <div className="studio-shell-sp" />
      {jumpButton}
      <div
        className="studio-shell-top-group"
        role="group"
        aria-label="Draft controls"
      >
        <IconButton
          type="button"
          label="Undo"
          title="Undo"
          data-tour="draft-undo"
          disabled={pending || history.position === 0}
          onClick={draft.undo}
        >
          <ShellUndoIcon size={18} />
        </IconButton>
        <IconButton
          type="button"
          label="Redo"
          title="Redo"
          disabled={pending || history.position + 1 === history.labels.length}
          onClick={draft.redo}
        >
          <ShellRedoIcon size={18} />
        </IconButton>
      </div>
      {reopenInspector}
      {onShare && (
        <button
          type="button"
          className={buttonClassName({
            variant: "secondary",
            className: "studio-shell-share-btn",
          })}
          ref={shareButtonRef}
          aria-label="Share"
          title="Share"
          aria-haspopup="dialog"
          onClick={onShare}
        >
          <ShellShareIcon size={16} />
          <span>Share</span>
        </button>
      )}
      {PlaytestView && (
        <button
          type="button"
          className={buttonClassName({
            variant: "secondary",
            className: "studio-shell-playtest-btn",
          })}
          ref={playtestToggle}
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
          activeSectionId={activeSectionId}
          phone={false}
          pendingBlocked={!sandbox && pending}
          pendingMessage={pendingTourBlockedMessage(pendingEdit)}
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
  phone,
  inspectorVisible,
  draft,
  registry,
  source,
  sandbox,
  heading,
  actions,
  title,
  stage,
  modes,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  sandbox: boolean;
  actions: ReactNode;
  phone: boolean;
  inspectorVisible: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  title: string;
  stage: Stage | undefined;
  modes: readonly { id: string; label: string }[] | undefined;
}) {
  // State, not a ref, so the picker can measure it during the first commit.
  const [header, setHeader] = useState<HTMLDivElement | null>(null);
  useStudioValue(draft.revision);
  useStudioValue(draft.mode);
  const selection = useGenerationSelection();
  useStageActionState(registry, draft, stage);
  const details = stage ? registry.editors[stage]?.heading?.(draft) : undefined;
  const goodBadge = Boolean(details?.badge && details.badgeTone === "good");
  const tool =
    !inspectorVisible || phone ? details?.inspectorAction : undefined;
  const baseSubtitle = stage
    ? (registry.stageSubtitle?.(draft, source, stage) ?? source.name)
    : source.name;
  const attention = stage && registry.stageAttention?.(draft, stage);
  const run =
    registry.contextualHelp &&
    stage !== "generate" &&
    stage !== "optimize" &&
    stage !== "analyze" &&
    selection?.report &&
    selection.current
      ? `Selected run ${selection.current.id.slice(0, 8)}`
      : "";
  const subtitle = [baseSubtitle, run].filter(Boolean).join(" · ");

  return (
    <div
      ref={setHeader}
      className="studio-shell-shead"
      data-badged={goodBadge}
      data-status={details?.status ? true : undefined}
    >
      <div className="studio-shell-shead-title">
        <div className="studio-shell-shead-row">
          <h1 ref={heading} tabIndex={-1} className="ui-title">
            {title}
          </h1>
          {details?.badge && (
            <span
              className={
                goodBadge
                  ? chipClassName({ variant: "good" })
                  : details.badgeTone === "attention"
                    ? chipClassName({ variant: "attention" })
                    : chipClassName()
              }
              title={details.badgeTitle}
            >
              {details.badgeLive && (
                <span className={dotClassName(true)} aria-hidden="true" />
              )}
              {details.badge}
            </span>
          )}
          {sandbox && <Chip>Tour sandbox</Chip>}
          {attention && (
            <Chip variant="attention" className="studio-shell-shead-attention">
              {attention}
            </Chip>
          )}
        </div>
        {subtitle && !(phone && goodBadge) && (
          <div className="studio-shell-shead-sub">{subtitle}</div>
        )}
        {details?.status && (
          <div className="studio-shell-shead-status">{details.status}</div>
        )}
      </div>
      {tool && (
        <Button
          type="button"
          variant="secondary"
          disabled={tool.disabled}
          data-tour={tool.tourId}
          onClick={tool.onClick}
        >
          {tool.label}
          {tool.icon}
        </Button>
      )}
      {stage === "game" && (
        <ModeSelector
          draft={draft}
          registry={registry}
          header={header}
          phone={phone}
          {...(modes !== undefined && { fallbackModes: modes })}
        />
      )}
      {actions}
    </div>
  );
}
