import * as Dialog from "@radix-ui/react-dialog";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";
import type { StudioDraft } from "../../model/draft";
import {
  BackIcon,
  CloseIcon,
  PanelIcon,
  PanelsIcon,
} from "../../stage-kit/icons";
import { StageInspectorPortalHosts } from "../../stage-kit/inspector-slot";
import { panels } from "../../model/registry";
import type {
  EditorProps,
  Panel,
  Stage,
  StudioRegistry,
} from "../../model/registry";
import { useTourHost } from "../../stage-kit/signals";
import { useRegisteredIssueCount } from "./draft-status";

export function PhonePanelsButton<Draft>({
  buttonRef,
  registry,
  draft,
  issuesAvailable,
  disabled,
  open,
  onOpen,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  registry: StudioRegistry<Draft>;
  draft: StudioDraft<Draft>;
  issuesAvailable: boolean;
  disabled: boolean;
  open: boolean;
  onOpen: () => void;
}) {
  const issueCount = useRegisteredIssueCount(registry, draft, issuesAvailable);
  const label =
    issueCount > 0
      ? `Panels, ${issueCount} ${issueCount === 1 ? "issue" : "issues"}`
      : "Panels";
  return (
    <button
      ref={buttonRef}
      type="button"
      className="studio-preview-icon-button"
      aria-label={label}
      data-tooltip="Panels"
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      onClick={onOpen}
    >
      <PanelsIcon />
      {issueCount > 0 && (
        <span className="studio-preview-badge" aria-hidden="true">
          {issueCount}
        </span>
      )}
    </button>
  );
}

export function PhonePanelsSheet<Draft>({
  open,
  sandbox,
  panel,
  panelTitle,
  hasCustomInspector,
  inspectorStages,
  activeStage,
  setStageHost,
  lastPanel,
  registeredPanels,
  panelAvailable,
  registry,
  draft,
  editorProps,
  pending,
  panelsButtonRef,
  sheetBodyRef,
  onSelectPanel,
  onBack,
  onClose,
}: {
  open: boolean;
  sandbox: boolean;
  panel: Panel | null;
  panelTitle: string;
  hasCustomInspector: boolean;
  inspectorStages: readonly Stage[];
  activeStage: Stage | undefined;
  setStageHost: (stage: Stage, element: HTMLDivElement | null) => void;
  lastPanel: Panel | null;
  registeredPanels: readonly Panel[];
  panelAvailable: (id: Panel) => boolean;
  registry: StudioRegistry<Draft>;
  draft: StudioDraft<Draft>;
  editorProps: EditorProps<Draft>;
  pending: boolean;
  panelsButtonRef: RefObject<HTMLButtonElement | null>;
  sheetBodyRef: RefObject<HTMLDivElement | null>;
  onSelectPanel: (id: Panel) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const tourHost = useTourHost();
  const [sheetDockNode, setSheetDockNode] = useState<HTMLDivElement | null>(
    null,
  );

  useEffect(() => {
    if (!sandbox || !open || !sheetDockNode || !tourHost) return;
    tourHost.setSheetDock(sheetDockNode);
    return () => {
      tourHost.setSheetDock(null);
    };
  }, [open, sandbox, sheetDockNode, tourHost]);

  const issueCount = useRegisteredIssueCount(
    registry,
    draft,
    panelAvailable("issues"),
  );
  const sheetTitleRef = useRef<HTMLHeadingElement>(null);
  const listButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );
  const wasOpenRef = useRef(false);

  const focusList = useEffectEvent(() => {
    const preferred = lastPanel ? listButtons.current[lastPanel] : null;
    const target =
      (preferred && !preferred.disabled ? preferred : null) ??
      registeredPanels
        .map((id) => listButtons.current[id])
        .find((button) => button && !button.disabled) ??
      sheetTitleRef.current;
    target?.focus();
  });

  useLayoutEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      return;
    }
    if (panel) {
      sheetTitleRef.current?.focus();
    } else {
      focusList();
    }
  }, [open, panel]);

  const PanelView = panel && registry.panels[panel];
  const dismissalLocked = panel !== null && pending;
  const available = panel ? panelAvailable(panel) : true;
  const showFallbackPanel = Boolean(
    PanelView && !(panel === "inspector" && hasCustomInspector),
  );

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="studio-preview-sheet-scrim" />
        <Dialog.Content
          className="studio-preview studio-preview-sheet"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (panel) {
              sheetTitleRef.current?.focus();
            } else {
              focusList();
            }
          }}
          onCloseAutoFocus={(event) => {
            if (panelsButtonRef.current?.isConnected) {
              event.preventDefault();
              panelsButtonRef.current.focus();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
        >
          <div className="studio-preview-sheet-grab" aria-hidden="true" />
          {sandbox && (
            <div ref={setSheetDockNode} className="studio-tour-sheet-dock" />
          )}
          <div className="studio-preview-sheet-head">
            {panel && (
              <button
                type="button"
                className="studio-preview-icon-button"
                aria-label="Back to panels"
                data-tooltip="Back to panels"
                disabled={dismissalLocked}
                onClick={onBack}
              >
                <BackIcon />
              </button>
            )}
            <Dialog.Title asChild>
              <h2 ref={sheetTitleRef} tabIndex={-1}>
                {panel ? panelTitle : "Panels"}
              </h2>
            </Dialog.Title>
            <button
              type="button"
              className="studio-preview-icon-button"
              aria-label="Close panels"
              data-tooltip="Close panels"
              disabled={dismissalLocked}
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </div>
          {!panel ? (
            <div className="studio-preview-sheet-list">
              {registeredPanels.map((id) => (
                <button
                  key={id}
                  ref={(element) => {
                    listButtons.current[id] = element;
                  }}
                  type="button"
                  aria-current={lastPanel === id ? "true" : undefined}
                  disabled={pending || !panelAvailable(id)}
                  onClick={() => onSelectPanel(id)}
                >
                  <PanelIcon panel={id} />
                  <span>{panels[id]}</span>
                  {id === "issues" && issueCount > 0 && (
                    <span className="studio-preview-sheet-note">
                      {issueCount === 1 ? "1 issue" : `${issueCount} issues`}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div ref={sheetBodyRef} className="studio-preview-sheet-body">
              {(!PanelView && panel !== "inspector") || !available ? (
                <p>{panels[panel]} is unavailable in this preview.</p>
              ) : null}
              {panel === "inspector" && (
                <StageInspectorPortalHosts
                  stages={inspectorStages}
                  activeStage={activeStage}
                  available={available}
                  setStageHost={setStageHost}
                />
              )}
              {PanelView && (
                <div
                  hidden={!available || !showFallbackPanel}
                  inert={!available || !showFallbackPanel}
                >
                  <PanelView {...editorProps} />
                </div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
