import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioDraft, StudioSelection } from "../../model/draft";
import { useStageInspectorHost } from "../../stage-kit/inspector-slot";
import type { Panel, Stage } from "../../model/registry";
import { usePhoneLayout } from "../../stage-kit/sticky-chrome";
import type { Dispatch, SetStateAction } from "react";

export function usePanels<Draft>({
  draft,
  firstPanel,
  pending,
  canRecoverPending,
  hasAnyPendingRecovery,
  setDraftMenuOpen,
  setPreferencesOpen,
}: {
  draft: StudioDraft<Draft>;
  firstPanel: Panel | undefined;
  pending: boolean;
  canRecoverPending: () => boolean;
  hasAnyPendingRecovery: () => boolean;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const pendingStageFocus = useRef<Stage | null>(null);
  const pendingSourceRef = useRef<"panel" | "stage" | "unknown" | null>(null);
  const panelRef = useRef<Panel | null>(null);
  const clickTarget = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // A stable portal target keeps the editor mounted when the sheet becomes
  // a column. Re-appending to the same parent would blur its focused control.
  const [inspectorRoot] = useState(() => {
    const root = document.createElement("div");
    root.style.display = "contents";
    return root;
  });
  const mountInspector = useCallback(
    (parent: HTMLElement | null) => {
      if (parent && inspectorRoot.parentElement !== parent)
        parent.append(inspectorRoot);
    },
    [inspectorRoot],
  );
  const [phoneSheetOpen, setPhoneSheetOpen] = useState(false);
  const phone = usePhoneLayout((nextPhone) => {
    const active = document.activeElement;
    const focusedStage =
      active instanceof HTMLElement
        ? (active.dataset["stage"] as Stage | undefined)
        : undefined;
    pendingStageFocus.current = focusedStage ?? null;

    const closingMountedPanel = nextPhone && panelRef.current !== null;
    const keepPendingPanel =
      closingMountedPanel && draft.pending.get() && canRecoverPending();
    if (
      closingMountedPanel &&
      !keepPendingPanel &&
      draft.pending.get() &&
      !hasAnyPendingRecovery() &&
      pendingSourceRef.current !== "stage"
    ) {
      pendingSourceRef.current = null;
      draft.discardPending();
    }

    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    if (nextPhone) {
      if (!draft.pending.get()) draft.finishEdit();
      setPhoneSheetOpen(keepPendingPanel);
      if (!keepPendingPanel) setPanel(null);
    } else {
      setPhoneSheetOpen(false);
    }
  });

  const [panel, setPanel] = useState<Panel | null>(() =>
    phone || window.matchMedia?.("(max-width: 1000px)").matches
      ? null
      : (firstPanel ?? null),
  );
  const returnFocus = useRef<HTMLElement | null>(null);
  panelRef.current = panel;
  useEffect(() => {
    if (!panel) inspectorRoot.remove();
  }, [inspectorRoot, panel]);
  useEffect(() => {
    const compact = window.matchMedia?.("(max-width: 1000px)");
    if (!compact) return;
    function collapse(event: MediaQueryListEvent) {
      if (event.matches && !draft.pending.get() && !phone) setPanel(null);
    }
    compact.addEventListener("change", collapse);
    return () => compact.removeEventListener("change", collapse);
  }, [draft, phone]);
  if (!pending) pendingSourceRef.current = null;

  useEffect(() => {
    return draft.pending.subscribe(() => {
      if (!draft.pending.get()) {
        pendingSourceRef.current = null;
        return;
      }
      const active = document.activeElement;
      if (active instanceof Node && inspectorRoot.contains(active)) {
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
  }, [draft, inspectorRoot]);

  return {
    phone,
    panel,
    setPanel,
    returnFocus,
    clickTarget,
    phoneSheetOpen,
    setPhoneSheetOpen,
    pendingStageFocus,
    contentRef,
    inspectorRoot,
    mountInspector,
  };
}

export function useInspectorPanels<Draft>({
  draft,
  canRecoverPending,
  phone,
  phoneSheetOpen,
  panel,
  setPanel,
  returnFocus,
  clickTarget,
  setPhoneSheetOpen,
  setDraftMenuOpen,
  setPreferencesOpen,
}: {
  draft: StudioDraft<Draft>;
  canRecoverPending: () => boolean;
  phone: boolean;
  phoneSheetOpen: boolean;
  panel: Panel | null;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  returnFocus: React.RefObject<HTMLElement | null>;
  clickTarget: React.RefObject<HTMLElement | null>;
  setPhoneSheetOpen: Dispatch<SetStateAction<boolean>>;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const openInspector = useCallback(() => {
    if (draft.pending.get() && !canRecoverPending()) return;
    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    if (phone && !phoneSheetOpen) {
      const active = clickTarget.current ?? document.activeElement;
      returnFocus.current =
        active instanceof HTMLElement &&
        active !== document.body &&
        !active.closest('[role="dialog"]')
          ? active
          : null;
    }
    setPanel("inspector");
    if (phone) setPhoneSheetOpen(true);
  }, [
    draft,
    canRecoverPending,
    phone,
    phoneSheetOpen,
    clickTarget,
    returnFocus,
  ]);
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
