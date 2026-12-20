import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioDraft, StudioSelection } from "../../model/draft";
import { useStageInspectorHost } from "../../stage-kit/inspector-slot";
import {
  panelOrder,
  type Panel,
  type Stage,
  type StudioRegistry,
} from "../../model/registry";
import { usePhoneLayout } from "../../stage-kit/sticky-chrome";
import type { Dispatch, SetStateAction } from "react";

export function usePanels<Draft>({
  draft,
  registry,
  pending,
  setDraftMenuOpen,
  setPreferencesOpen,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  pending: boolean;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const pendingStageFocus = useRef<Stage | null>(null);
  const pendingSourceRef = useRef<"panel" | "stage" | "unknown" | null>(null);
  const panelRef = useRef<Panel | null>(null);
  const phoneSheetOpenRef = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const desktopPanelRef = useRef<HTMLElement>(null);
  const phoneSheetBodyRef = useRef<HTMLDivElement>(null);
  const [phoneSheetOpen, setPhoneSheetOpen] = useState(false);
  const phone = usePhoneLayout((nextPhone) => {
    const active = document.activeElement;
    const focusedStage =
      active instanceof HTMLElement
        ? (active.dataset["stage"] as Stage | undefined)
        : undefined;
    pendingStageFocus.current = focusedStage ?? null;

    const closingMountedPanel =
      panelRef.current !== null && (nextPhone || phoneSheetOpenRef.current);
    if (
      closingMountedPanel &&
      draft.pending.get() &&
      pendingSourceRef.current !== "stage"
    ) {
      pendingSourceRef.current = null;
      draft.discardPending();
    }

    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    if (nextPhone) {
      if (!draft.pending.get()) draft.finishEdit();
      setPhoneSheetOpen(false);
      setPanel(null);
    } else {
      setPhoneSheetOpen(false);
    }
  });

  const [panel, setPanel] = useState<Panel | null>(() =>
    phone ? null : (panelOrder.find((id) => registry.panels[id]) ?? null),
  );
  const returnFocus = useRef<HTMLElement | null>(null);
  panelRef.current = panel;
  phoneSheetOpenRef.current = phoneSheetOpen;
  if (!pending) pendingSourceRef.current = null;

  useEffect(() => {
    return draft.pending.subscribe(() => {
      if (!draft.pending.get()) {
        pendingSourceRef.current = null;
        return;
      }
      const active = document.activeElement;
      if (
        active instanceof Node &&
        (desktopPanelRef.current?.contains(active) ||
          phoneSheetBodyRef.current?.contains(active))
      ) {
        pendingSourceRef.current = "panel";
      } else if (
        active instanceof Node &&
        contentRef.current?.contains(active)
      ) {
        pendingSourceRef.current = "stage";
      } else {
        pendingSourceRef.current = "unknown";
      }
    });
  }, [draft]);

  return {
    phone,
    panel,
    setPanel,
    returnFocus,
    phoneSheetOpen,
    setPhoneSheetOpen,
    pendingStageFocus,
    contentRef,
    desktopPanelRef,
    phoneSheetBodyRef,
  };
}

export function useInspectorPanels<Draft>({
  draft,
  phone,
  panel,
  setPanel,
  returnFocus,
  setPhoneSheetOpen,
  setDraftMenuOpen,
  setPreferencesOpen,
}: {
  draft: StudioDraft<Draft>;
  phone: boolean;
  panel: Panel | null;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  returnFocus: React.RefObject<HTMLElement | null>;
  setPhoneSheetOpen: Dispatch<SetStateAction<boolean>>;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const openInspector = useCallback(() => {
    if (draft.pending.get()) return;
    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    const active = document.activeElement;
    if (
      phone &&
      active instanceof HTMLElement &&
      !active.closest('[role="dialog"]')
    )
      returnFocus.current = active;
    setPanel("inspector");
    if (phone) setPhoneSheetOpen(true);
  }, [draft, phone, returnFocus]);
  const closeInspector = useCallback(() => {
    if (draft.pending.get()) return;
    if (phone) {
      setPhoneSheetOpen(false);
      setPanel(null);
    } else if (panel === "inspector") {
      setPanel(null);
    }
  }, [draft, panel, phone]);
  const inspect = useCallback(
    (selected: StudioSelection) => {
      if (draft.pending.get()) return;
      draft.select(selected);
      openInspector();
    },
    [draft, openInspector],
  );
  const {
    store: inspectorHostStore,
    metadataByStage,
    setStageHost,
  } = useStageInspectorHost(openInspector, closeInspector);
  return {
    openInspector,
    closeInspector,
    inspect,
    inspectorHostStore,
    metadataByStage,
    setStageHost,
  };
}
