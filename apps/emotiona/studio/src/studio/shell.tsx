import { statusClassName } from "@slotbench/ui/status";
import { buttonClassName, Button, IconButton } from "@slotbench/ui/button";
import { panelClassName } from "@slotbench/ui/panel";
// These come before the shell's styles, which win over them at equal specificity.
import "../stage-kit/theme-kit.css";
import "../stage-kit/mode-inheritance-bar.css";
import "../editor/paytable.css";
import {
  Activity,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { ReactNode, Ref } from "react";
import {
  acquirePreferencesSandbox,
  updatePreferences,
  usePreference,
  useSyncMotionAttribute,
} from "../preferences";
import { selectAutomatically } from "../model/automatic-section";
import { useStudioValue } from "../model/draft";
import type { PendingEditRegistration, StudioDraft } from "../model/draft";
import {
  StageInspectorHostProvider,
  StageInspectorScopeProvider,
} from "../stage-kit/inspector-slot";
import { panelOrder, panels, stageOrder, stages } from "../model/registry";
import type {
  EditorProps,
  OnDemand,
  Panel,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../model/registry";
import { ConfirmDialog } from "../stage-kit/draft-confirm-dialog";
import { DraftLayers } from "../stage-kit/dismissal";
import { ConnectionStrip } from "../stage-kit/connection-strip";
import { PreferencesMenu } from "../stage-kit/preferences-menu";
import { useWideToggleAvailable } from "../stage-kit/sticky-chrome";
import { useTourHost } from "../stage-kit/signals";
import { Skeleton } from "@slotbench/ui/skeleton";
import { ToastHost } from "@slotbench/ui/toast";
import { WagerModeSwitcher } from "../stage-kit/wager-mode-switcher";
import { WAGER_MODES_UI_ENABLED } from "../model/wager-modes";
import { WorkflowHelp } from "./workflow-help";
import type { ShellAccountActions } from "./shell/account-menu";
import {
  DraftMenu,
  type DraftSaveRequest,
  type ShareBridge,
} from "./shell/draft-menu";
import {
  UnsavedWorkWarning,
  useRegisteredIssueCount,
} from "./shell/draft-status";
import { DesktopTopBar, PlaytestGameTag, StageHeader } from "./shell/header";
import {
  PhoneSectionStrip,
  PhoneStageBar,
  PhoneTopBar,
} from "./shell/phone-bars";
import { InspectorHost, InspectorSheet } from "./shell/inspector";
import {
  AskStudioButton,
  createChatSurface,
  useChatSources,
  useWindowMatches,
  PIN_QUERY,
} from "../chat/panel/surface";
import { GameOpenerContext } from "../chat/panel/open-game";
import { ChatSlot } from "./shell/ask-studio";
import { PreviewSlot } from "./shell/preview-slot";
import type { PreviewPlace } from "./shell/preview-strip";
import { previewOf } from "../model/proposal-preview";
import type { LinesDraft } from "../model/lines-draft";
import { payKey } from "../model/paytable-model";
import {
  hasPendingEditRecovery,
  hasStagePendingRecovery,
  PendingEditActions,
  pendingTourBlockedMessage,
  StageActionSlot,
} from "./shell/actions";
import { CloseIcon } from "../stage-kit/icons";
import { JumpButton } from "./shell/jump-button";
import type { JumpPalette as JumpPaletteView } from "./shell/jump-palette";
import { LazyBoundary } from "./lazy-boundary";
import { onDemand } from "./on-demand";
import { hasShortcutOverlay, useStudioShortcuts } from "./shell/use-shortcuts";
import { DesktopRail } from "./shell/rail";
import { LOCKED_STAGE_REASON, useStageState } from "./shell/stage-state";
import { useInspectorPanels, usePanels } from "./shell/use-panels";
import {
  usePlaytestSurface,
  usePlaytestSurfaceState,
} from "./shell/use-playtest-surface";
import type { StudioShellHandle } from "./shell/use-playtest-surface";
import { ViewSlot } from "./shell/view-slot";
import "./shell.css";

export {
  DraftHistorySlot,
  useDraftMenuLayout,
  useDraftMenuOpen,
  useReportDraftConflict,
} from "./shell/draft-menu";

export type { StudioShellHandle } from "./shell/use-playtest-surface";
export type { ShellAccountActions } from "./shell/account-menu";

const jumpPalette = onDemand(
  async () => (await import("./shell/jump-palette")).JumpPalette,
);
const keyboardHelp = onDemand(
  async () => (await import("./shell/jump-palette")).ShortcutDialog,
);

const RAIL_COLLAPSED_KEY = "emotiona:studio-rail-collapsed";

function readRailCollapsed(): boolean {
  try {
    return localStorage.getItem(RAIL_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Ask Studio reads and edits lines games only. */
function isLinesDraft(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "awards" in value &&
    "symbols" in value
  );
}

function writeRailCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Blocked browser storage leaves the rail usable for this session.
  }
}

import type { AccountGameContext } from "./account-top-bar";

export function StudioShell<Draft>({
  ref,
  available,
  draft,
  registry,
  source,
  modes,
  stage,
  visible,
  onOpenPlaytest,
  onStage,
  onExit,
  onGoToWelcome = onExit,
  exitLabel,
  exitButton,
  account,
  releaseVersion,
  savedHistory,
  saved = false,
  sandbox = false,
  protectedDraft,
  protectedSaved = false,
  alert = "",
  onDismissAlert,
  renderCovered,
  focusCover,
}: {
  ref?: Ref<StudioShellHandle>;
  available: readonly Stage[];
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  modes?: readonly { id: string; label: string }[];
  stage: Stage | undefined;
  visible: boolean;
  onOpenPlaytest?: () => void;
  onStage: (stage: Stage) => void;
  onExit?: (trigger?: HTMLButtonElement) => void;
  onGoToWelcome?: (trigger: HTMLButtonElement) => void;
  exitLabel?: string;
  exitButton?: ReactNode;
  account?: ShellAccountActions;
  releaseVersion?: ReactNode;
  savedHistory?: ReactNode;
  saved?: boolean;
  sandbox?: boolean;
  protectedDraft?: StudioDraft<Draft> | undefined;
  protectedSaved?: boolean;
  alert?: string;
  onDismissAlert?: () => void;
  renderCovered?: (game: AccountGameContext) => ReactNode;
  /** Focuses the screen that replaced this one, once a dialog here closes. */
  focusCover?: () => void;
}) {
  const tourHost = useTourHost();
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const history = useStudioValue(draft.history);
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const pendingEdit = useStudioValue(draft.pendingEdit);
  const estimatesStale = useStudioValue(draft.estimatesStale);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const gameButtonRef = useRef<HTMLButtonElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const stageButtons = useRef<Partial<Record<Stage, HTMLButtonElement | null>>>(
    {},
  );
  const [draftMenuOpen, setDraftMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [shortcutDialog, setShortcutDialog] = useState<"jump" | "help" | null>(
    null,
  );
  const [jumpFocus, setJumpFocus] = useState<"heading" | "inspector" | null>(
    null,
  );
  const tourBusy =
    Boolean(tourHost?.loading) ||
    Boolean(tourHost?.active && tourHost.launchId !== null);
  const shortcutFocus = useRef<HTMLElement | null>(null);
  const shortcutSave = useRef<(() => void) | null>(null);
  const returnFromAccount = useRef<(() => void) | null>(null);
  const [railCollapsedPref, setRailCollapsedPref] =
    useState<boolean>(readRailCollapsed);

  const wideLayout = usePreference(
    (preferences) => preferences.layoutWidth === "wide",
  );
  const wideToggleAvailable = useWideToggleAvailable();
  useSyncMotionAttribute();
  useLayoutEffect(() => {
    if (!sandbox) return;
    return acquirePreferencesSandbox();
  }, [sandbox]);
  const {
    playtestState,
    setPlaytestState,
    playtestOpen,
    playtestReturnScrollRef,
    wasPlaytestOpenRef,
  } = usePlaytestSurfaceState(registry);
  const [conflictState, setConflictState] = useState<{
    conflict: boolean;
    message: string;
    gone?: "archived" | "deleted" | undefined;
  }>({ conflict: false, message: "" });

  const reportConflict = useCallback(
    (conflict: boolean, message: string, gone?: "archived" | "deleted") => {
      setConflictState((previous) =>
        previous.conflict === conflict &&
        previous.message === message &&
        previous.gone === gone
          ? previous
          : { conflict, message, gone },
      );
    },
    [],
  );

  const panelAvailable = (id: Panel) =>
    registry.panelCapabilities?.[id]?.every((capability) =>
      registry.capabilities.has(capability),
    ) ?? true;
  const registeredPanels = panelOrder.filter((id) => registry.panels[id]);
  const canRecoverPending = useCallback(
    () => hasStagePendingRecovery(registry, { draft, stage, available }),
    [registry, draft, stage, available],
  );
  const canRecoverInInspector = useCallback(
    () => canRecoverPending() && draft.pendingEdit.get()?.inInspector !== false,
    [canRecoverPending, draft],
  );
  const hasAnyPendingRecovery = useCallback(
    () => hasPendingEditRecovery(registry, { draft, available }),
    [registry, draft, available],
  );
  const firstPanel = registeredPanels.find(panelAvailable);
  const {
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
  } = usePanels({
    draft,
    firstPanel,
    pending,
    canRecoverPending: canRecoverInInspector,
    hasAnyPendingRecovery,
    setDraftMenuOpen,
    setPreferencesOpen,
  });

  const {
    stageLocked,
    currentSections,
    activeSectionId,
    activeSection,
    sectionLocked,
    redirectNotice,
    setRedirectNotice,
    clearRedirectNotice,
    checkingResult,
    summary,
  } = useStageState({
    draft,
    registry,
    stage,
    available,
    sandbox,
  });

  const [panelStage, setPanelStage] = useState(stage);
  if (panelStage !== stage) {
    setPanelStage(stage);
    if (phone && jumpFocus !== "inspector") {
      setPhoneSheetOpen(false);
      setPanel(null);
    } else if (panel === "preview") {
      setPanel("inspector");
    }
  }

  const mainRef = useRef<HTMLElement>(null);
  const focusPanel = useRef(false);
  useLayoutEffect(() => {
    if (panel && focusPanel.current) {
      focusPanel.current = false;
      inspectorRoot
        .querySelector<HTMLButtonElement>('[role="tab"][tabindex="0"]')
        ?.focus();
    }
  }, [panel, inspectorRoot]);
  const heading = useRef<HTMLHeadingElement>(null);
  const playtestToggle = useRef<HTMLButtonElement>(null);
  const reopenButton = useRef<HTMLButtonElement>(null);
  const [focusReopen, setFocusReopen] = useState(false);
  useLayoutEffect(() => {
    if (focusReopen) {
      reopenButton.current?.focus();
      setFocusReopen(false);
    }
  }, [focusReopen]);

  // The chat is offered to a signed-in account, outside the live tour's sandbox.
  const [chat] = useState(createChatSurface);
  const opener = use(GameOpenerContext);
  const conversationScope = opener?.conversation ?? null;
  useLayoutEffect(() => {
    const before = chat.conversationScope.get();
    chat.conversationScope.set(conversationScope);
    // A first save also moves the conversation of a reopened draft whose chat
    // hasn't been opened yet, so no session is there to do it.
    if (before && !before.game && conversationScope?.game && !chat.session)
      void import("../chat/panel/conversation-store").then(
        ({ loadConversation }) => loadConversation(conversationScope),
      );
  }, [chat, conversationScope]);
  const [chatEligible] = useState(
    () =>
      account !== undefined &&
      !sandbox &&
      isLinesDraft(draft.revision.get().value),
  );
  const chatSources = useChatSources(chatEligible);
  useEffect(() => () => chat.dispose(), [chat]);
  useEffect(() => {
    chat.name = source.name;
  }, [chat, source.name]);
  const chatOffered = chatSources !== null;
  const initialChat = opener?.initialChat;
  const restoreChat = useEffectEvent(() => {
    if (!initialChat?.entries.get().length) return chat.restore(phone);
    if (phone) {
      chat.show(true);
      chat.expanded.set(true);
    } else chat.pin(true);
  });
  useEffect(() => {
    if (chatOffered) restoreChat();
  }, [chatOffered]);
  const chatPinned = useStudioValue(chat.pinned);
  const chatOpen = useStudioValue(chat.open);
  const chatFits = useWindowMatches(PIN_QUERY);
  const railCramped = useWindowMatches("(max-width: 1499px)");
  const chatColumn =
    chatOffered &&
    visible &&
    !playtestOpen &&
    !phone &&
    chatPinned &&
    chatOpen &&
    chatFits;
  // A narrow window keeps the rail to icons beside the column. The saved
  // setting stays as it is.
  const railHeld = chatColumn && railCramped;
  const railSlim = !sandbox && (railCollapsedPref || railHeld);

  const openStage = useCallback(
    (next: Stage) => {
      if (!available.includes(next) || (phoneSheetOpen && draft.pending.get()))
        return;
      draft.finishEdit();
      setDraftMenuOpen(false);
      setAccountMenuOpen(false);
      setPhoneSheetOpen(false);
      if (next !== stage && phone) setPanel(null);
      setPreferencesOpen(false);
      setHelpOpen(false);
      if (playtestOpen) {
        setPlaytestState((previous) => ({ ...previous, open: false }));
        if (next === stage) return;
        playtestReturnScrollRef.current = null;
      }
      const nextSections = registry.editors[next]?.sections;
      if (stageLocked(next)) {
        if (nextSections?.defaultUnlockedId)
          selectAutomatically(
            nextSections,
            draft,
            nextSections.defaultUnlockedId,
          );
        setRedirectNotice(LOCKED_STAGE_REASON);
      } else if (next === "export" && next !== stage && nextSections?.items[0])
        selectAutomatically(nextSections, draft, nextSections.items[0].id);
      onStage(next);
    },
    [
      available,
      draft,
      onStage,
      phone,
      phoneSheetOpen,
      playtestOpen,
      stage,
      registry.editors,
      setRedirectNotice,
      stageLocked,
    ],
  );

  const { openPlaytest, closePlaytest } = usePlaytestSurface({
    draft,
    registry,
    stage,
    onOpenPlaytest,
    setDraftMenuOpen,
    setPreferencesOpen,
    setPhoneSheetOpen,
    playtestState,
    setPlaytestState,
    playtestReturnScrollRef,
  });

  const handlePreferencesOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        setDraftMenuOpen(false);
        setAccountMenuOpen(false);
        setHelpOpen(false);
        if (phone && !draft.pending.get()) {
          setPhoneSheetOpen(false);
          setPanel(null);
        }
      }
      setPreferencesOpen(nextOpen);
    },
    [draft, phone],
  );

  const {
    openInspector,
    closeInspector,
    inspect,
    inspectorHostStore,
    metadataByStage,
    setStageHost,
  } = useInspectorPanels({
    draft,
    canRecoverPending: canRecoverInInspector,
    phone,
    phoneSheetOpen,
    panel,
    setPanel,
    returnFocus,
    clickTarget,
    setPhoneSheetOpen,
    setDraftMenuOpen,
    setPreferencesOpen,
  });

  const draftSaveRequest = useRef<DraftSaveRequest | null>(null);
  const requestDraftSave = useCallback(async () => {
    const review = () => setDraftMenuOpen(true);
    if (!draft.pending.get() && draftSaveRequest.current)
      return draftSaveRequest.current(review);
    review();
    return "review" as const;
  }, [draft]);
  const draftBlocker: EditorProps<Draft>["draftBlocker"] =
    !sandbox && savedHistory && conflictState.conflict
      ? {
          kind: conflictState.gone ?? "conflict",
          reason:
            conflictState.gone === "archived"
              ? "This game is archived"
              : conflictState.gone === "deleted"
                ? "This game was deleted"
                : "Changed in another tab",
          open: () => setDraftMenuOpen(true),
        }
      : pending
        ? {
            kind: "pending",
            reason: `Unapplied ${pendingEdit?.name ?? "edit"}`,
            open: () => {
              if (pendingEdit) handleRejectedPendingEdit(pendingEdit);
              else if (pendingStage) onStage(pendingStage);
            },
          }
        : undefined;

  const baseEditorProps: EditorProps<Draft> = {
    draft,
    stage,
    available,
    inspect,
    openStage,
    ...(registry.playtest ? { openPlaytest } : {}),
    gameTitle: source.name,
    ...(draftBlocker ? { draftBlocker } : {}),
    ...(!sandbox && savedHistory && (!saved || dirty || conflictState.conflict)
      ? {
          draftSave: {
            reason: conflictState.conflict
              ? "Resolve the save conflict first"
              : saved
                ? "Unsaved changes"
                : "Draft not saved",
            neverSaved: !saved,
            disabled: pending,
            save: requestDraftSave,
          },
        }
      : {}),
  };

  useLayoutEffect(() => {
    const wasOpen = wasPlaytestOpenRef.current;
    wasPlaytestOpenRef.current = playtestOpen;
    if (playtestOpen && !wasOpen) {
      if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
      return;
    }
    if (!playtestOpen && wasOpen) {
      const savedScrollY = playtestReturnScrollRef.current;
      playtestReturnScrollRef.current = null;
      if (savedScrollY !== null && typeof window.scrollTo === "function") {
        window.scrollTo(0, savedScrollY);
      }
      return;
    }
    if (!visible || playtestOpen) return;
    draft.finishEdit();
    heading.current?.focus();
  }, [draft, playtestOpen, stage, visible]);

  useLayoutEffect(() => {
    if (!jumpFocus) return;
    const target =
      jumpFocus === "heading"
        ? heading.current
        : inspectorRoot.querySelector<HTMLButtonElement>(
            '[role="tab"][tabindex="0"]',
          );
    target?.focus({ preventScroll: true });
    setJumpFocus(null);
  }, [inspectorRoot, jumpFocus]);

  useLayoutEffect(() => {
    const stageToFocus = pendingStageFocus.current;
    if (!stageToFocus) return;
    pendingStageFocus.current = null;
    stageButtons.current[stageToFocus]?.focus();
  }, [phone]);

  const shareTrigger = useRef<HTMLElement | null>(null);
  const [dismissals, setDismissals] = useState(0);
  const layers = useMemo(
    () => ({ dismissals, covered: !visible }),
    [dismissals, visible],
  );
  const closeDraftDialogs = useCallback(() => {
    shareTrigger.current = null;
    setShareOpen(false);
    setDismissals((count) => count + 1);
  }, []);

  // Close menus/sheets when the workspace is covered (e.g. tour starting).
  useEffect(() => {
    if (visible) return;
    closeDraftDialogs();
    setAccountMenuOpen(false);
    setPreferencesOpen(false);
    setHelpOpen(false);
    setDraftMenuOpen(false);
    // An unapplied edit stays open in the phone sheet or the panel.
    if (draft.pending.get()) return;
    setPhoneSheetOpen(false);
    if (phone) setPanel(null);
  }, [closeDraftDialogs, draft, phone, visible]);

  useEffect(() => {
    if (tourBusy || (!visible && !renderCovered)) setShortcutDialog(null);
  }, [renderCovered, tourBusy, visible]);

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
    setFocusReopen(true);
  }

  const signOutReturnFocus = useRef<HTMLElement | null>(null);
  const requestSignOut = useCallback(
    (returnFocus?: HTMLElement | null) => {
      if (!account) return;
      draft.finishEdit();
      const guardedDraft = sandbox ? protectedDraft : draft;
      if (guardedDraft) {
        guardedDraft.finishEdit();
        if (guardedDraft.dirty.get() || guardedDraft.pending.get()) {
          signOutReturnFocus.current = returnFocus ?? null;
          setConfirmSignOut(true);
          return;
        }
      }
      account.onSignOut();
    },
    [account, draft, protectedDraft, sandbox],
  );

  useImperativeHandle(
    ref,
    () => ({
      openPlaytest,
      holdsPendingSheet: () => phone && phoneSheetOpen && draft.pending.get(),
      requestSignOut,
      closeSignOut: () => {
        signOutReturnFocus.current = heading.current;
        setConfirmSignOut(false);
      },
      focusHeading: () => heading.current?.focus({ preventScroll: true }),
      showEntry: () => {
        setDraftMenuOpen(false);
        setAccountMenuOpen(false);
        setPreferencesOpen(false);
        setHelpOpen(false);
        setPhoneSheetOpen(false);
        if (phone) setPanel(null);
        // A dialog that closes here hands focus to the heading, not its button.
        shortcutFocus.current = null;
        returnFromAccount.current = null;
        setShortcutDialog(null);
        closeDraftDialogs();
        playtestReturnScrollRef.current = null;
        setPlaytestState((previous) =>
          previous.open ? { ...previous, open: false } : previous,
        );
        clearRedirectNotice();
        setJumpFocus("heading");
      },
    }),
    [
      clearRedirectNotice,
      closeDraftDialogs,
      openPlaytest,
      phone,
      phoneSheetOpen,
      draft,
      requestSignOut,
    ],
  );

  const issueCount = useRegisteredIssueCount(
    registry,
    draft,
    panelAvailable("issues"),
  );
  const activeInspectorMeta = stage ? metadataByStage[stage] : undefined;
  const hasCustomInspector = Boolean(activeInspectorMeta);
  const activePanelTitle = playtestOpen
    ? "Session"
    : panel === "inspector" && activeInspectorMeta?.title
      ? activeInspectorMeta.title
      : panel
        ? panels[panel]
        : "";
  const inspectorStages = useMemo(() => {
    const list: Stage[] = [...visited];
    if (stage && !list.includes(stage)) list.push(stage);
    if (pendingStage && !list.includes(pendingStage)) list.push(pendingStage);
    return list;
  }, [visited, stage, pendingStage]);
  const title = activeSection
    ? activeSection.label
    : stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";
  const PlaytestView = registry.playtest;
  const playtestReturnStage = playtestState.returnStage ?? stage;

  const saveLabel = sandbox
    ? "Tour sandbox"
    : conflictState.conflict
      ? "Save conflict"
      : dirty
        ? saved
          ? "Unsaved changes"
          : "Draft · not saved"
        : saved
          ? "Saved"
          : "Draft · not saved";
  const saveAttention = !sandbox && (conflictState.conflict || dirty || !saved);

  const toggleWideLayout = useCallback(() => {
    updatePreferences((current) => ({
      layoutWidth: current.layoutWidth === "wide" ? "centered" : "wide",
    }));
  }, []);

  const toggleRailSlim = useCallback(() => {
    if (railHeld) return;
    setRailCollapsedPref((previous) => {
      const next = !previous;
      if (!sandbox) writeRailCollapsed(next);
      return next;
    });
  }, [railHeld, sandbox]);

  const menuTriggerRef = phone ? moreButtonRef : gameButtonRef;
  const shareTriggerRef = phone ? moreButtonRef : shareButtonRef;
  /** Focuses a closed dialog's button, or the heading of what is on screen. */
  const returnFocusTo = useCallback(
    (trigger: HTMLElement | null) => {
      for (const target of [trigger, heading.current, playtestToggle.current]) {
        if (!target?.isConnected || target.closest("[hidden], [inert]"))
          continue;
        target.focus({ preventScroll: true });
        if (document.activeElement === target) return;
      }
      focusCover?.();
    },
    [focusCover],
  );
  // What closed gives focus back to its own button. Move it on after that.
  const focusEntry = useEffectEvent(() => {
    const { activeElement } = document;
    if (visible || !activeElement || activeElement === document.body)
      returnFocusTo(null);
  });
  useEffect(() => {
    if (!dismissals) return;
    // Once the member moves focus themselves, it stays where they put it.
    let acted = false;
    let moved = false;
    const note = ({ type }: Event) => {
      if (type === "focusin") moved ||= acted;
      else acted = true;
    };
    const types = ["keydown", "pointerdown", "focusin"];
    for (const type of types) window.addEventListener(type, note, true);
    let timer = window.setTimeout(() => {
      timer = window.setTimeout(() => {
        if (!moved) focusEntry();
      });
    });
    return () => {
      window.clearTimeout(timer);
      for (const type of types) window.removeEventListener(type, note, true);
    };
  }, [dismissals]);
  const reviewPending =
    draftBlocker?.kind === "pending" ? draftBlocker.open : undefined;
  const reviewPendingRef = useRef(reviewPending);
  useLayoutEffect(() => {
    reviewPendingRef.current = reviewPending;
  });
  const share = useMemo<ShareBridge>(
    () => ({
      open: shareOpen,
      setOpen: (next) => {
        if (next) {
          shareTrigger.current = shareTriggerRef.current;
          setDraftMenuOpen(false);
          setAccountMenuOpen(false);
          setPreferencesOpen(false);
          setHelpOpen(false);
        }
        setShareOpen(next);
      },
      reviewEdit: () => {
        setShareOpen(false);
        (reviewPendingRef.current ?? (() => setDraftMenuOpen(true)))();
      },
      reviewConflict: () => {
        setShareOpen(false);
        setDraftMenuOpen(true);
      },
      restoreFocus: () => returnFocusTo(shareTrigger.current),
    }),
    [returnFocusTo, shareOpen, shareTriggerRef],
  );
  const shortcutBlocked =
    tourBusy ||
    draftMenuOpen ||
    accountMenuOpen ||
    preferencesOpen ||
    helpOpen ||
    phoneSheetOpen ||
    confirmSignOut;

  function openShortcutDialog(
    dialog: "jump" | "help",
    trigger = document.activeElement,
    onReturn?: () => void,
  ) {
    if (shortcutBlocked || hasShortcutOverlay()) return;
    shortcutFocus.current = trigger instanceof HTMLElement ? trigger : null;
    returnFromAccount.current = onReturn ?? null;
    setShortcutDialog(dialog);
  }

  function finishShortcutDialog(run?: () => void) {
    const trigger = shortcutFocus.current;
    if (run) {
      // Run after Radix has closed the palette so its focus trap cannot
      // pull focus away from a destination or a newly opened dialog.
      run();
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body && !hasShortcutOverlay()) {
          returnFocusTo(trigger);
        }
      });
    } else {
      returnFocusTo(trigger);
    }
    shortcutFocus.current = null;
    returnFromAccount.current = null;
  }

  function shortcutLoadFailure(retry: () => void) {
    return (
      <ConfirmDialog
        open
        title={shortcutDialog === "jump" ? "Jump to" : "Keyboard shortcuts"}
        description={
          <span role="alert">This part of Studio couldn't load.</span>
        }
        confirmLabel="Try again"
        confirmTone="primary"
        cancelLabel="Close"
        onConfirm={retry}
        onCancel={() => {
          setShortcutDialog(null);
          requestAnimationFrame(() => finishShortcutDialog());
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
      />
    );
  }

  function jumpToStage(next: Stage) {
    if (!available.includes(next)) return;
    const leaveAccount = returnFromAccount.current;
    leaveAccount?.();
    openStage(next);
    setJumpFocus("heading");
  }

  function jumpToSection(next: Stage, id: string) {
    const sections = registry.editors[next]?.sections;
    const section = sections?.items.find((item) => item.id === id);
    if (
      !sections ||
      !section ||
      !available.includes(next) ||
      sectionLocked(section) ||
      draft.pending.get()
    ) {
      return;
    }
    jumpToStage(next);
    sections.select(draft, id);
    clearRedirectNotice();
  }

  function jumpToSymbol(id: string) {
    if (!available.includes("game") || draft.pending.get()) return;
    const trigger = shortcutFocus.current;
    if (
      registry.editors.game?.sections?.items.some(
        (item) => item.id === "Symbols",
      )
    ) {
      jumpToSection("game", "Symbols");
    } else {
      jumpToStage("game");
    }
    inspect({ kind: "symbol", id });
    if (phone) {
      returnFocus.current = trigger;
    }
    setJumpFocus("inspector");
  }

  function showAward(cell: {
    symbolId: string;
    count: number;
    modeId: string;
  }) {
    if (!available.includes("game") || draft.pending.get()) return;
    draft.setMode(cell.modeId);
    if (
      registry.editors.game?.sections?.items.some(
        (item) => item.id === "Paytable",
      )
    ) {
      jumpToSection("game", "Paytable");
    } else {
      jumpToStage("game");
    }
    draft.select({ kind: "paytable", id: payKey(cell) });
  }

  /** Brings the stage a proposal's preview is drawn on into view. */
  function showPreview(place: PreviewPlace) {
    if (draft.pending.get()) return;
    const next = place === "paytable" ? "game" : "targets";
    const awards = previewOf(draft).get()?.awards ?? [];
    const [first] = awards;
    if (
      place === "paytable" &&
      first &&
      awards.every(({ modeId }) => modeId === first.modeId)
    )
      draft.setMode(first.modeId);
    openStage(next);
    registry.editors[next]?.sections?.select(
      draft,
      place === "paytable" ? "Paytable" : "mix",
    );
    clearRedirectNotice();
  }

  function toggleInspectorFromShortcut() {
    if ((draft.pending.get() && !canRecoverInInspector()) || !firstPanel)
      return;
    if (panel && (!phone || phoneSheetOpen)) {
      closePanel();
      return;
    }
    if (!draft.pending.get()) draft.finishEdit();
    if (phone) {
      returnFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setPhoneSheetOpen(true);
    } else {
      focusPanel.current = true;
    }
    setPanel(panel ?? firstPanel);
  }

  useStudioShortcuts(visible && !shortcutBlocked && !shortcutDialog, {
    jump: () => openShortcutDialog("jump"),
    help: () => openShortcutDialog("help"),
    stage: openStage,
    rail: () => {
      if (!phone && !playtestOpen) toggleRailSlim();
    },
    inspector: () => {
      if (!playtestOpen) toggleInspectorFromShortcut();
    },
    ...(PlaytestView &&
      !playtestOpen &&
      !pending && { playtest: openPlaytest }),
    ...(chatSources && !playtestOpen && { ask: () => chat.show(phone) }),
    save: () => {
      if (!playtestOpen) shortcutSave.current?.();
    },
    undo: () => {
      if (!playtestOpen && !draft.pending.get()) draft.undo();
    },
    redo: () => {
      if (!playtestOpen && !draft.pending.get()) draft.redo();
    },
  });

  const jumpButton = (
    <JumpButton
      phone={phone}
      onClick={(event) => openShortcutDialog("jump", event.currentTarget)}
    />
  );

  const askButton = chatSources && !playtestOpen && (
    <AskStudioButton surface={chat} phone={phone} />
  );

  const inspector = playtestOpen
    ? Boolean(panel)
    : panel &&
      registeredPanels.includes(panel) && (
        <InspectorHost
          panel={panel}
          registeredPanels={registeredPanels}
          panelAvailable={panelAvailable}
          issueCount={issueCount}
          selectPanel={(id) => {
            if (!draft.pending.get()) draft.finishEdit();
            setPanel(id);
          }}
          activeStage={stage}
          inspectorStages={inspectorStages}
          setStageHost={setStageHost}
          hasCustomInspector={hasCustomInspector}
          registry={registry}
          editorProps={baseEditorProps}
          closeButton={
            !phone && (
              <IconButton
                type="button"
                label={`Close ${activePanelTitle}`}
                disabled={pending}
                onClick={closePanel}
              >
                <CloseIcon />
              </IconButton>
            )
          }
        />
      );
  const handleRejectedPendingEdit = useCallback(
    (edit: PendingEditRegistration) => {
      setDraftMenuOpen(false);
      setAccountMenuOpen(false);
      setPreferencesOpen(false);
      setHelpOpen(false);
      if (playtestOpen) {
        setPlaytestState((previous) => ({ ...previous, open: false }));
      }
      if (stage !== edit.stage && available.includes(edit.stage)) {
        if (edit.inInspector) setJumpFocus("inspector");
        onStage(edit.stage);
      }
      if (edit.inInspector) {
        setPanel("inspector");
        if (phone) setPhoneSheetOpen(true);
      } else if (phone) {
        setPhoneSheetOpen(false);
        setPanel(null);
      }
      edit.reveal?.();
    },
    [
      available,
      onStage,
      phone,
      playtestOpen,
      setPanel,
      setPhoneSheetOpen,
      setPlaytestState,
      stage,
    ],
  );

  function focusAfterRuleResolution() {
    const focusTarget = pendingEdit?.focusOnResolve;
    requestAnimationFrame(() => {
      const preferred =
        focusTarget?.(inspectorRoot) ??
        inspectorRoot.querySelector<HTMLElement>('[data-win-field="priority"]');
      const preferredVisible =
        preferred?.checkVisibility?.() ??
        Boolean(preferred?.getClientRects().length);
      const activeTab =
        panel && (!phone || phoneSheetOpen)
          ? inspectorRoot.querySelector<HTMLElement>(
              '[role="tab"][tabindex="0"]',
            )
          : null;
      const fallback = phone ? moreButtonRef.current : heading.current;
      (preferredVisible ? preferred : (activeTab ?? fallback))?.focus();
    });
  }
  const actionSlot = (
    <DraftLayers value={layers}>
      <StageActionSlot
        registry={registry}
        editorProps={baseEditorProps}
        phone={phone}
        visible={visible}
        playtest={playtestOpen}
        recover={phone && !phoneSheetOpen && canRecoverPending()}
        dockRecovery
        onResolve={focusAfterRuleResolution}
        onReject={handleRejectedPendingEdit}
      />
    </DraftLayers>
  );

  const recoveryActions = !playtestOpen && pending && (
    <StageActionSlot
      registry={registry}
      editorProps={baseEditorProps}
      phone={phone}
      visible={visible}
      playtest={false}
      recover
      onResolve={focusAfterRuleResolution}
      onReject={handleRejectedPendingEdit}
    />
  );

  // The strip sticks to the top bar. Only stage content clears the heading too.
  useLayoutEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    const topOffset = phone
      ? currentSections && !playtestOpen
        ? 108
        : 52
      : 48;
    const header = phone
      ? null
      : mainRef.current?.querySelector<HTMLElement>(".studio-shell-shead");
    const strip = mainRef.current?.querySelector<HTMLElement>(
      "[data-connection-host]",
    );
    function measure() {
      const headerHeight = Math.ceil(
        header?.getBoundingClientRect().height ?? 0,
      );
      const stripOffset =
        parseFloat(
          getComputedStyle(root).getPropertyValue(
            "--studio-connection-strip-offset",
          ),
        ) || 0;
      const sticky = topOffset + headerHeight + stripOffset;
      root.style.setProperty("--studio-shead-height", `${headerHeight}px`);
      root.style.setProperty("scroll-padding-top", `${sticky + 8}px`);
      if (sandbox) tourHost?.setStickyHeight(sticky);
    }
    root.style.setProperty("--studio-preview-sticky-height", `${topOffset}px`);
    if (phone) {
      root.style.setProperty(
        "scroll-padding-bottom",
        "calc(var(--studio-dock-offset) + env(safe-area-inset-bottom, 0px) + 8px)",
      );
    }
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    if (header) observer?.observe(header);
    if (strip) observer?.observe(strip);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--studio-preview-sticky-height");
      root.style.removeProperty("--studio-shead-height");
      root.style.removeProperty("scroll-padding-top");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [currentSections, phone, playtestOpen, visible, sandbox, tourHost]);

  const workspace = (
    <StageInspectorHostProvider store={inspectorHostStore}>
      <main
        ref={mainRef}
        className={`studio-preview studio-shell${phone ? " is-phone" : " is-desktop"}${!phone && railSlim ? " is-slim" : ""}${chatColumn ? " has-chat-column" : ""}`}
        data-stage={stage ?? undefined}
        data-workspace={playtestOpen ? "playtest" : undefined}
        data-wide={wideLayout ? "true" : undefined}
        inert={
          phone &&
          (phoneSheetOpen || draftMenuOpen || preferencesOpen || helpOpen)
        }
      >
        {phone ? (
          <>
            <PhoneTopBar
              gameName={source.name}
              saveLabel={saveLabel}
              saveAttention={saveAttention}
              pending={pending}
              jumpButton={
                <>
                  {askButton}
                  {jumpButton}
                </>
              }
              PlaytestView={PlaytestView}
              playtestToggle={playtestToggle}
              moreButtonRef={moreButtonRef}
              moreOpen={draftMenuOpen}
              onGoToWelcome={onGoToWelcome}
              onOpenPlaytest={playtestOpen ? closePlaytest : openPlaytest}
              onToggleMore={() => {
                setPreferencesOpen(false);
                setHelpOpen(false);
                setDraftMenuOpen((open) => !open);
              }}
            />
            {!playtestOpen && currentSections && (
              <PhoneSectionStrip
                sections={currentSections}
                activeSectionId={activeSectionId}
                draft={draft}
                pending={pending}
                sectionLocked={sectionLocked}
                onSelectSection={(section) => {
                  clearRedirectNotice();
                  currentSections.select(draft, section.id);
                }}
                onLockedAttempt={() => setRedirectNotice(LOCKED_STAGE_REASON)}
              />
            )}
          </>
        ) : (
          <DesktopTopBar
            draft={draft}
            source={source}
            registry={registry}
            stage={stage}
            activeSectionId={activeSectionId}
            sandbox={sandbox}
            pending={pending}
            estimatesStale={estimatesStale}
            history={history}
            saveLabel={saveLabel}
            saveAttention={saveAttention}
            jumpButton={
              <>
                {askButton}
                {jumpButton}
              </>
            }
            gameButtonRef={gameButtonRef}
            accountButtonRef={accountButtonRef}
            gameMenuOpen={draftMenuOpen}
            setGameMenuOpen={setDraftMenuOpen}
            accountMenuOpen={accountMenuOpen}
            setAccountMenuOpen={setAccountMenuOpen}
            setPreferencesOpen={setPreferencesOpen}
            reopenInspector={
              !panel &&
              firstPanel && (
                <button
                  type="button"
                  className={buttonClassName()}
                  ref={reopenButton}
                  data-inspector-trigger=""
                  disabled={pending && !canRecoverInInspector()}
                  onClick={() => {
                    if (draft.pending.get() && !canRecoverInInspector()) return;
                    if (!draft.pending.get()) draft.finishEdit();
                    focusPanel.current = true;
                    setPanel(firstPanel);
                  }}
                >
                  {playtestOpen ? "Session" : panels[firstPanel]}
                </button>
              )
            }
            shareButtonRef={shareButtonRef}
            onShare={
              !sandbox && savedHistory ? () => share.setOpen(true) : undefined
            }
            PlaytestView={PlaytestView}
            playtestToggle={playtestToggle}
            openPlaytest={playtestOpen ? closePlaytest : openPlaytest}
            account={account}
            releaseVersion={releaseVersion}
            onRequestSignOut={requestSignOut}
            onGoToWelcome={onGoToWelcome}
          />
        )}
        {visible && <ConnectionStrip />}

        <div className="studio-shell-frame">
          {!phone && (
            <DesktopRail
              slim={railSlim}
              held={railHeld}
              onToggleSlim={toggleRailSlim}
              stage={stage}
              available={available}
              registry={registry}
              draft={draft}
              pending={pending}
              pendingStage={pendingStage}
              visited={visited}
              stageLocked={stageLocked}
              sandbox={sandbox}
              playtestOpen={playtestOpen}
              stageButtons={stageButtons}
              currentSections={currentSections}
              activeSectionId={activeSectionId}
              sectionLocked={sectionLocked}
              summary={summary}
              onOpenStage={openStage}
              onSelectSection={(section) => {
                clearRedirectNotice();
                currentSections?.select(draft, section.id);
              }}
              onLockedAttempt={() => setRedirectNotice(LOCKED_STAGE_REASON)}
              onOpenPlaytest={playtestOpen ? closePlaytest : openPlaytest}
            />
          )}

          <div
            className="studio-shell-main"
            data-scroll-workspace={
              stage && !playtestOpen && registry.editors[stage]?.scrollWorkspace
            }
          >
            {!playtestOpen && (
              <StageHeader
                phone={phone}
                inspectorVisible={Boolean(inspector) && panel === "inspector"}
                draft={draft}
                registry={registry}
                source={source}
                sandbox={sandbox}
                heading={heading}
                actions={!phone && actionSlot}
                title={title}
                stage={stage}
                modes={modes}
              />
            )}
            {!phone && recoveryActions}
            {!playtestOpen && WAGER_MODES_UI_ENABLED && (
              <WagerModeSwitcher draft={draft} />
            )}
            {alert && (
              <div className="studio-preview-card studio-preview-notice studio-preview-host-alert">
                <p role="alert">{alert}</p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    heading.current?.focus();
                    onDismissAlert?.();
                  }}
                >
                  Dismiss
                </Button>
              </div>
            )}
            {!playtestOpen && redirectNotice && (
              <div className="studio-preview-notice studio-shell-locked-notice">
                <span
                  className={statusClassName()}
                  data-status="attention"
                  aria-hidden="true"
                />
                <p role="status">{redirectNotice}</p>
                <span className="studio-shell-sp" />
                <Button type="button" onClick={clearRedirectNotice}>
                  Dismiss
                </Button>
              </div>
            )}
            {!playtestOpen && conflictState.conflict && !draftMenuOpen && (
              <div className="studio-preview-card studio-preview-notice studio-preview-conflict-notice">
                <p role="alert">
                  {conflictState.message ||
                    `${(conflictState.gone && draftBlocker?.reason) || "A newer draft was saved elsewhere"}. Your edits are still in this tab.`}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setDraftMenuOpen(true)}
                >
                  Review conflict
                </Button>
              </div>
            )}
            {!playtestOpen && pendingStage && pendingStage !== stage && (
              <div
                className={
                  available.includes(pendingStage) && pendingEdit
                    ? "studio-preview-card studio-preview-notice studio-preview-pending-notice"
                    : "studio-preview-card studio-preview-notice"
                }
              >
                {available.includes(pendingStage) ? (
                  pendingEdit ? (
                    <>
                      <p role="status">
                        Unapplied {pendingEdit.name} edit in{" "}
                        {stages[pendingStage]}.
                      </p>
                      <PendingEditActions
                        draft={draft}
                        pendingEdit={pendingEdit}
                        onResolve={() => heading.current?.focus()}
                        onReject={handleRejectedPendingEdit}
                      />
                    </>
                  ) : (
                    <p role="status">
                      Return to {stages[pendingStage]} to finish the unapplied
                      edit.
                    </p>
                  )
                ) : (
                  <>
                    <p role="status">
                      {stages[pendingStage]} is unavailable. Discard the
                      unapplied input to continue with the last valid draft.
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        draft.discardPending();
                        heading.current?.focus();
                      }}
                    >
                      Discard unapplied {stages[pendingStage]} input
                    </Button>
                  </>
                )}
              </div>
            )}
            <div
              className="studio-preview-work"
              data-stage={stage ?? undefined}
              data-workspace={playtestOpen ? "playtest" : undefined}
            >
              <div
                ref={contentRef}
                className="studio-preview-content"
                onClickCapture={(event) => {
                  if (!phone || !(event.target instanceof Element)) return;
                  // Touch browsers need not focus a button before its click handler.
                  clickTarget.current = event.target.closest<HTMLElement>(
                    "button, a[href], input, [tabindex], [role=button]",
                  );
                }}
                onClick={() => {
                  // A native tap can flush microtasks between capture and bubble.
                  // Clear only after the row's click handler has run.
                  clickTarget.current = null;
                }}
              >
                {chatSources && !playtestOpen && (
                  <PreviewSlot
                    draft={draft}
                    place={
                      stage === "game" && activeSectionId === "Paytable"
                        ? "paytable"
                        : stage === "targets" && activeSectionId !== "features"
                          ? "targets"
                          : null
                    }
                    show={showPreview}
                  />
                )}
                {!playtestOpen && !stage && (
                  <p role="status">
                    No preview editor is currently available. This draft is
                    still open in this tab.
                  </p>
                )}
                {/* Keep visited editors' unapplied input through capability rollback and Playtest round-trips. */}
                {stageOrder.map((id) => {
                  const editor = registry.editors[id];
                  const View = editor?.View;
                  const active = !playtestOpen && id === stage;
                  return (
                    View &&
                    (id === stage || visited.includes(id)) && (
                      <Activity
                        key={id}
                        mode={active && !checkingResult ? "visible" : "hidden"}
                      >
                        <StageInspectorScopeProvider
                          stageId={id}
                          active={active}
                          openInspector={openInspector}
                          closeInspector={closeInspector}
                          recoveryActions={phone ? recoveryActions : undefined}
                        >
                          <DraftLayers value={layers}>
                            <section aria-label={stages[id]}>
                              <ViewSlot
                                view={View}
                                name={stages[id]}
                                props={{
                                  ...baseEditorProps,
                                  ...(editor.sections
                                    ? { shellSections: true }
                                    : {}),
                                }}
                                onRetry={() => heading.current?.focus()}
                              />
                            </section>
                          </DraftLayers>
                        </StageInspectorScopeProvider>
                      </Activity>
                    )
                  );
                })}
                {checkingResult && !playtestOpen && (
                  <div
                    className={panelClassName({
                      className: "studio-result-loading",
                    })}
                  >
                    <Skeleton rows={4} label="Checking the result" />
                  </div>
                )}
                {playtestState.visited && PlaytestView && (
                  // Playtest listens to the whole window, so it stops while Welcome
                  // or a tour covers this game.
                  <Activity
                    mode={visible && playtestOpen ? "visible" : "hidden"}
                  >
                    <PlaytestGameTag draft={draft} name={source.name} />
                    <DraftLayers value={layers}>
                      <ViewSlot
                        view={PlaytestView}
                        name="Playtest"
                        props={{
                          draft,
                          source,
                          shell: {
                            phone,
                            inspector:
                              playtestOpen &&
                              panel &&
                              (!phone || phoneSheetOpen)
                                ? inspectorRoot
                                : null,
                            openInspector,
                            closeInspector: closePanel,
                          },
                          returnStage: playtestReturnStage,
                          launchOptions: playtestState.launch,
                          shortcutsSuspended: shortcutDialog !== null,
                          onClose: closePlaytest,
                          openStage,
                        }}
                        onRetry={() => playtestToggle.current?.focus()}
                      />
                    </DraftLayers>
                  </Activity>
                )}
              </div>
            </div>
            {chatSources && visible && !playtestOpen && (
              <DraftLayers value={layers}>
                <ChatSlot
                  surface={chat}
                  draft={draft as unknown as StudioDraft<LinesDraft>}
                  phone={phone}
                  sources={chatSources}
                  {...(available.includes("game") && { showAward })}
                  showPreview={showPreview}
                  {...(available.includes("optimize") && {
                    openOptimize: () => openStage("optimize"),
                  })}
                  {...(available.includes("generate") && {
                    openGenerate: () => openStage("generate"),
                  })}
                />
              </DraftLayers>
            )}
          </div>
          {!phone && inspector && (
            <aside
              ref={mountInspector}
              aria-label={activePanelTitle}
              className="studio-preview-panel"
            />
          )}
        </div>
        {phone && actionSlot}

        {!sandbox && <UnsavedWorkWarning draft={draft} />}

        {phone && (
          <PhoneStageBar
            stage={stage}
            available={available}
            registry={registry}
            draft={draft}
            pendingStage={pendingStage}
            visited={visited}
            stageLocked={stageLocked}
            sandbox={sandbox}
            playtestOpen={playtestOpen}
            stageButtons={stageButtons}
            onOpenStage={openStage}
          />
        )}
      </main>

      {!playtestOpen &&
        inspector &&
        (!phone || phoneSheetOpen) &&
        createPortal(
          <div
            style={{ display: "contents" }}
            onKeyDown={(event) => {
              if (!phone && event.key === "Escape" && !event.defaultPrevented)
                closePanel();
            }}
          >
            {inspector}
          </div>,
          inspectorRoot,
        )}
      <DraftMenu
        share={share}
        draftSaveRequest={draftSaveRequest}
        open={draftMenuOpen}
        phone={phone}
        sandbox={sandbox}
        gameName={source.name}
        saveLabel={saveLabel}
        saveAttention={saveAttention}
        draft={draft}
        saved={saved}
        dirty={dirty}
        pending={pending}
        conflict={conflictState.conflict}
        savedHistory={
          !sandbox && savedHistory ? (
            <DraftLayers value={layers}>{savedHistory}</DraftLayers>
          ) : undefined
        }
        shortcutSave={shortcutSave}
        triggerRef={menuTriggerRef}
        wideToggleAvailable={wideToggleAvailable}
        wideLayout={wideLayout}
        onToggleWideLayout={toggleWideLayout}
        onOpenPreferences={() => handlePreferencesOpenChange(true)}
        hasHelp={Boolean(stage && registry.contextualHelp)}
        onOpenHelp={() => {
          setPreferencesOpen(false);
          setHelpOpen(true);
        }}
        inspectorLabel={
          playtestOpen ? "Session" : firstPanel && panels[firstPanel]
        }
        issueCount={issueCount}
        canRecoverPending={canRecoverInInspector()}
        onOpenInspector={() => {
          if (draft.pending.get() && !canRecoverInInspector()) return;
          if (!draft.pending.get()) draft.finishEdit();
          setPreferencesOpen(false);
          setHelpOpen(false);
          returnFocus.current = moreButtonRef.current;
          setPanel(panel ?? firstPanel ?? null);
          setPhoneSheetOpen(true);
        }}
        onExit={onExit}
        exitLabel={exitLabel}
        exitButton={exitButton}
        account={account}
        releaseVersion={releaseVersion}
        onRequestSignOut={account ? requestSignOut : undefined}
        reportConflict={reportConflict}
        onClose={() => setDraftMenuOpen(false)}
      />

      <PreferencesMenu
        phone={phone}
        sandbox={sandbox}
        wideToggleAvailable={wideToggleAvailable}
        open={preferencesOpen}
        onOpenChange={handlePreferencesOpenChange}
        hideTrigger
        returnFocusRef={menuTriggerRef}
      />

      {phone && stage && registry.contextualHelp && (
        <WorkflowHelp
          stage={stage}
          activeSectionId={activeSectionId}
          phone
          open={helpOpen}
          onOpenChange={setHelpOpen}
          hideTrigger
          returnFocusRef={moreButtonRef}
          pendingBlocked={!sandbox && pending}
          pendingMessage={pendingTourBlockedMessage(pendingEdit)}
        />
      )}

      {phone && phoneSheetOpen && inspector && (
        <InspectorSheet
          sandbox={sandbox}
          title={activePanelTitle}
          returnFocus={returnFocus}
          fallbackFocus={moreButtonRef}
          pending={pending}
          onClose={() => {
            if (draft.pending.get()) return;
            draft.finishEdit();
            setPhoneSheetOpen(false);
            setPanel(null);
          }}
        >
          <div className="studio-preview-sheet-body" ref={mountInspector} />
          {recoveryActions && (
            <div className="studio-sheet-recovery-fallback">
              {recoveryActions}
            </div>
          )}
          {visible && <ToastHost className="studio-inspector-toast" />}
        </InspectorSheet>
      )}
      {account && (
        <ConfirmDialog
          open={confirmSignOut}
          title={
            (sandbox ? protectedSaved : saved)
              ? "Discard unsaved changes?"
              : "Discard session-only changes?"
          }
          description="Signing out clears unsaved changes in this tab."
          confirmLabel="Discard and sign out"
          confirmTone="danger"
          onCancel={() => setConfirmSignOut(false)}
          onConfirm={() => {
            setConfirmSignOut(false);
            account.onSignOut();
          }}
          onCloseAutoFocus={(event) => {
            const target =
              signOutReturnFocus.current ??
              (phone ? moreButtonRef.current : accountButtonRef.current);
            signOutReturnFocus.current = null;
            event.preventDefault();
            returnFocusTo(target);
          }}
        />
      )}
      {visible && !(phone && phoneSheetOpen && inspector) && <ToastHost />}
      {!tourBusy &&
        (visible || renderCovered) &&
        (shortcutDialog === "jump" ? (
          <LazyBoundary
            view={jumpPalette as OnDemand<typeof JumpPaletteView<Draft>>}
            loading={null}
            failure={shortcutLoadFailure}
          >
            {(JumpPalette) => (
              <JumpPalette
                registry={registry}
                editorProps={{ ...baseEditorProps, openStage: jumpToStage }}
                showActions={visible && !playtestOpen}
                canInspect={
                  available.includes("game") &&
                  Boolean(registry.panels.inspector) &&
                  panelAvailable("inspector")
                }
                sectionLocked={sectionLocked}
                openSection={jumpToSection}
                openSymbol={jumpToSymbol}
                close={() => setShortcutDialog(null)}
                onDismiss={finishShortcutDialog}
              />
            )}
          </LazyBoundary>
        ) : shortcutDialog === "help" ? (
          <LazyBoundary
            view={keyboardHelp}
            loading={null}
            failure={shortcutLoadFailure}
          >
            {(ShortcutDialog) => (
              <ShortcutDialog
                askStudio={chatSources !== null}
                close={() => setShortcutDialog(null)}
                restoreFocus={finishShortcutDialog}
              />
            )}
          </LazyBoundary>
        ) : null)}
      {renderCovered?.({
        name: source.name,
        saveLabel,
        saveAttention,
        ...(!sandbox &&
          pending && {
            tourBlockedMessage: pendingTourBlockedMessage(
              pendingEdit,
              "Go back to Studio, then ",
            ),
          }),
        openJump: (trigger, onBack) =>
          openShortcutDialog("jump", trigger, onBack),
        onRequestSignOut: requestSignOut,
      })}
    </StageInspectorHostProvider>
  );
  const { DraftScope } = registry;
  return DraftScope ? (
    <DraftScope draft={draft}>{workspace}</DraftScope>
  ) : (
    workspace
  );
}
