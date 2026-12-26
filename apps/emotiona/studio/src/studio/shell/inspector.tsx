import { Chip } from "@slotbench/ui/chip";
import { Button } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { panels } from "../../model/registry";
import type {
  Panel,
  EditorProps,
  Stage,
  StudioRegistry,
} from "../../model/registry";
import { StageInspectorPortalHosts } from "../../stage-kit/inspector-slot";
import { useTourHost } from "../../stage-kit/signals";

export function InspectorHost<Draft>({
  panel,
  registeredPanels,
  panelAvailable,
  issueCount,
  selectPanel,
  closeButton,
  inspectorStages,
  activeStage,
  setStageHost,
  hasCustomInspector,
  registry,
  editorProps,
}: {
  panel: Panel;
  registeredPanels: readonly Panel[];
  panelAvailable: (id: Panel) => boolean;
  issueCount: number;
  selectPanel: (id: Panel) => void;
  closeButton?: ReactNode;
  inspectorStages: readonly Stage[];
  activeStage: Stage | undefined;
  setStageHost: (stage: Stage, element: HTMLDivElement | null) => void;
  hasCustomInspector: boolean;
  registry: StudioRegistry<Draft>;
  editorProps: EditorProps<Draft>;
}) {
  const id = useId();
  const tabs = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>({});
  const enabled = registeredPanels.filter(panelAvailable);
  const previousPanel = useRef(panel);
  const previousStage = useRef(activeStage);
  useLayoutEffect(() => {
    // A Preview control can select an Inspector item while this host stays open.
    if (
      previousStage.current === activeStage &&
      previousPanel.current !== panel
    ) {
      tabs.current[panel]?.focus();
    }
    previousPanel.current = panel;
    previousStage.current = activeStage;
  }, [activeStage, panel]);
  return (
    <>
      <div className="studio-inspector-head">
        <div
          role="tablist"
          aria-label="Utility panels"
          className="studio-inspector-tabs"
        >
          {registeredPanels.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={id + key}
              ref={(node) => {
                tabs.current[key] = node;
              }}
              aria-controls={id + "-body-" + key}
              aria-label={
                key === "issues" && issueCount > 0
                  ? `Issues, ${issueCount} ${issueCount === 1 ? "issue" : "issues"}`
                  : undefined
              }
              aria-selected={key === panel}
              tabIndex={
                key === (panelAvailable(panel) ? panel : enabled[0]) ? 0 : -1
              }
              disabled={!panelAvailable(key)}
              onClick={() => selectPanel(key)}
              onKeyDown={(event) => {
                const index = enabled.indexOf(key);
                let next: Panel | undefined;
                switch (event.key) {
                  case "ArrowRight":
                    next = enabled[(index + 1) % enabled.length];
                    break;
                  case "ArrowLeft":
                    next = enabled.at(index - 1);
                    break;
                  case "Home":
                    next = enabled[0];
                    break;
                  case "End":
                    next = enabled.at(-1);
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                if (next) {
                  tabs.current[next]?.focus();
                  selectPanel(next);
                }
              }}
            >
              {panels[key]}
              {key === "issues" && issueCount > 0 && (
                <Chip variant="attention" aria-hidden="true">
                  {issueCount}
                </Chip>
              )}
            </button>
          ))}
        </div>
        {closeButton}
      </div>
      {registeredPanels.map((key) => {
        const PanelView = registry.panels[key];
        const inspector = key === "inspector";
        const active = panel === key;
        const available = panelAvailable(key);
        return (
          <div
            key={key}
            role="tabpanel"
            id={id + "-body-" + key}
            aria-labelledby={id + key}
            className="studio-inspector-body"
            hidden={!active}
            inert={!active}
          >
            {/* Keep both kinds of editor mounted while another tab is visible. */}
            {inspector && (
              <StageInspectorPortalHosts
                stages={inspectorStages}
                activeStage={activeStage}
                available={available}
                setStageHost={setStageHost}
              />
            )}
            {active && !available && (
              <p>{panels[key]} is unavailable in this preview.</p>
            )}
            {available && PanelView && (inspector || active) && (
              <div
                hidden={inspector && hasCustomInspector}
                inert={inspector && hasCustomInspector}
              >
                <PanelView {...editorProps} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function InspectorSheet({
  sandbox,
  title,
  returnFocus,
  fallbackFocus,
  pending,
  onClose,
  children,
}: {
  sandbox: boolean;
  title: string;
  returnFocus: RefObject<HTMLElement | null>;
  fallbackFocus: RefObject<HTMLElement | null>;
  pending: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const tourHost = useTourHost();
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sandbox || !dock || !tourHost) return;
    tourHost.setSheetDock(dock);
    return () => tourHost.setSheetDock(null);
  }, [sandbox, dock, tourHost]);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="studio-preview-sheet-scrim" />
        <Dialog.Content
          ref={sheet}
          className="studio-preview studio-preview-sheet studio-inspector-sheet"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const candidates = sheet.current?.querySelectorAll<HTMLElement>(
              "[data-inspector-focus-request] [data-inspector-entry]:enabled",
            );
            const requested =
              candidates &&
              Array.from(candidates).find(
                (candidate) =>
                  !candidate.closest(
                    '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]',
                  ) &&
                  (candidate.checkVisibility?.({ visibilityProperty: true }) ??
                    true),
              );
            const tab = sheet.current?.querySelector<HTMLButtonElement>(
              '[role="tab"][tabindex="0"]',
            );
            (requested ?? tab)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const opener = returnFocus.current;
            if (opener?.isConnected && !opener.closest("[hidden], [inert]"))
              opener.focus();
            if (document.activeElement !== opener)
              fallbackFocus.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (
              pending ||
              (event.target instanceof HTMLElement &&
                event.target.hasAttribute("data-cancel-on-escape"))
            ) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <div className="studio-preview-sheet-grab" aria-hidden="true" />
          <Dialog.Title className="studio-preview-sr-only">
            {title}
          </Dialog.Title>
          {sandbox && <div ref={setDock} className="studio-tour-sheet-dock" />}
          {children}
          <Button
            type="button"
            variant="secondary"
            data-tour="inspector-done"
            disabled={pending}
            onClick={onClose}
          >
            Done
          </Button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
