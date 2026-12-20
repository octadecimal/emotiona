import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import { stageOrder, stages } from "../../model/registry";
import type {
  EditorProps,
  Stage,
  StudioRegistry,
  StudioStageSection,
} from "../../model/registry";
import { CloseIcon } from "../../stage-kit/icons";
import { resolveStageActions, useStageActionState } from "./actions";
import { ShellLockIcon } from "./icons";
import { LOCKED_STAGE_REASON } from "./stage-state";
import { studioShortcuts } from "./use-shortcuts";
import "./jump-palette.css";

function SearchIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <circle cx="11" cy="11" r="6" />
      <path d="m15.5 15.5 4.5 4.5" />
    </svg>
  );
}

export function JumpButton({
  phone,
  onClick,
}: {
  phone: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className={`studio-jump-trigger${phone ? " is-phone" : ""}`}
      aria-label="Jump to"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      title="Jump to (Ctrl K)"
      onClick={onClick}
    >
      <SearchIcon size={phone ? 18 : 14} />
      {!phone && (
        <>
          <span>Jump to</span>
          <kbd className="ui-key">Ctrl K</kbd>
        </>
      )}
    </button>
  );
}

interface Entry {
  id: string;
  label: string;
  detail?: string;
  shortcut?: string;
  icon?: ReactNode;
  disabled?: boolean;
  keywords?: string;
  run: () => void;
}

interface EntryGroup {
  label: string;
  entries: readonly Entry[];
}

export function JumpPalette<Draft>({
  registry,
  editorProps,
  showActions,
  canInspect,
  sectionLocked,
  openSection,
  openSymbol,
  close,
  onDismiss,
}: {
  registry: StudioRegistry<Draft>;
  editorProps: EditorProps<Draft>;
  showActions: boolean;
  canInspect: boolean;
  sectionLocked: (section: StudioStageSection) => boolean;
  openSection: (stage: Stage, sectionId: string) => void;
  openSymbol: (id: string) => void;
  close: () => void;
  onDismiss: (run?: () => void) => void;
}) {
  const { available, draft, stage, openStage } = editorProps;
  useStudioValue(draft.mode);
  useStudioValue(draft.selection);
  useStudioValue(draft.revision);
  const sectionUnavailable = useStudioValue(draft.pending);
  useStageActionState(registry, draft, showActions ? stage : undefined);
  const stageActions = showActions
    ? resolveStageActions(registry, editorProps)
    : undefined;
  const actions: Entry[] =
    stage && stageActions
      ? [
          ...(stageActions.palette ?? []),
          stageActions.primary,
          ...(stageActions.secondary ?? []),
        ].flatMap((action, index) =>
          action
            ? [
                {
                  id: `action-${index}`,
                  label: action.label,
                  detail: stages[stage],
                  disabled: action.disabled ?? false,
                  run: action.onClick,
                },
              ]
            : [],
        )
      : [];

  const destinations = stageOrder.flatMap<Entry>((id, index) => {
    if (!available.includes(id)) return [];
    const stageLabel = stages[id];
    const shortcut = `G ${index + 1}`;
    const sections = registry.editors[id]?.sections?.items ?? [];
    return [
      {
        id,
        label: stageLabel,
        shortcut,
        run: () => openStage(id),
      },
      ...sections.map((section) => {
        const locked = sectionLocked(section);
        return {
          id: `${id}:${section.id}`,
          label: `${stageLabel} › ${section.label}`,
          ...(locked
            ? { detail: LOCKED_STAGE_REASON, icon: <ShellLockIcon size={14} /> }
            : {}),
          disabled: locked || sectionUnavailable,
          run: () => openSection(id, section.id),
        };
      }),
    ];
  });

  const symbols: Entry[] = canInspect
    ? (registry.jumpSymbols?.(draft) ?? []).map(({ id, name, icon }) => ({
        id: `symbol:${id}`,
        label: name,
        icon,
        keywords: id,
        disabled: sectionUnavailable,
        run: () => openSymbol(id),
      }))
    : [];

  return (
    <PaletteDialog
      groups={[
        { label: "Actions", entries: actions },
        { label: "Go to", entries: destinations },
        { label: "Symbols", entries: symbols },
      ]}
      close={close}
      onDismiss={onDismiss}
    />
  );
}

function PaletteDialog({
  groups,
  close,
  onDismiss,
}: {
  groups: readonly EntryGroup[];
  close: () => void;
  onDismiss: (run?: () => void) => void;
}) {
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string>();
  const listId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef<(() => void) | undefined>(undefined);
  const terms = query.trim().toLowerCase().split(/\s+/u);
  const matches = groups
    .map(({ label, entries }) => ({
      label,
      entries: entries.filter((entry) => {
        const text =
          `${entry.label} ${entry.keywords ?? ""} ${label}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }),
    }))
    .filter(({ entries }) => entries.length > 0);
  const entries = matches.flatMap(({ entries }) => entries);
  const active =
    entries.find(({ id }) => id === pickedId) ??
    entries.find(({ disabled }) => !disabled) ??
    entries[0];
  const optionId = (id: string) => `${listId}-${encodeURIComponent(id)}`;
  const activeOptionId = active && optionId(active.id);

  useEffect(() => {
    if (activeOptionId) {
      document.getElementById(activeOptionId)?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [activeOptionId]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const content = dialog.current;
    if (!viewport || !content) return;
    const syncViewport = () => {
      content.style.setProperty(
        "--studio-jump-viewport",
        `${viewport.height}px`,
      );
      content.style.setProperty("--studio-jump-top", `${viewport.offsetTop}px`);
    };
    syncViewport();
    viewport.addEventListener("resize", syncViewport);
    viewport.addEventListener("scroll", syncViewport);
    return () => {
      viewport.removeEventListener("resize", syncViewport);
      viewport.removeEventListener("scroll", syncViewport);
    };
  }, []);

  function invoke(entry: Entry) {
    if (entry.disabled) return;
    selection.current = entry.run;
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (active) invoke(active);
    } else if (
      active &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = entries.indexOf(active);
      const next = entries[(index + step + entries.length) % entries.length];
      setPickedId(next?.id);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-jump-scrim" />
        <Dialog.Content
          ref={dialog}
          className="studio-preview studio-jump-dialog"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onDismiss(selection.current);
          }}
        >
          <Dialog.Title className="studio-preview-sr-only">
            Jump to
          </Dialog.Title>
          <div className="studio-jump-search">
            <SearchIcon />
            <input
              ref={input}
              aria-label="Search Studio"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={activeOptionId}
              placeholder="Jump to…"
              type="text"
              autoComplete="off"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPickedId(undefined);
              }}
              onKeyDown={handleKey}
            />
            <Dialog.Close
              className="studio-jump-close"
              aria-label="Close Jump to"
            >
              <kbd className="ui-key">Esc</kbd>
            </Dialog.Close>
          </div>
          <div
            id={listId}
            className="studio-jump-results"
            role="listbox"
            aria-label="Jump to results"
          >
            {matches.map(({ label, entries }) => (
              <div key={label} role="group" aria-label={label}>
                <div
                  className="ui-eyebrow studio-jump-group"
                  aria-hidden="true"
                >
                  {label}
                </div>
                {entries.map((entry) => (
                  <div
                    key={entry.id}
                    id={optionId(entry.id)}
                    role="option"
                    className="studio-jump-option"
                    aria-label={entry.label}
                    aria-description={entry.detail}
                    aria-selected={active?.id === entry.id}
                    aria-disabled={entry.disabled || undefined}
                    onMouseMove={() => setPickedId(entry.id)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => invoke(entry)}
                  >
                    {entry.icon && (
                      <span className="studio-jump-icon">{entry.icon}</span>
                    )}
                    <span>{entry.label}</span>
                    {entry.detail && (
                      <span className="ui-label studio-jump-detail">
                        {entry.detail}
                      </span>
                    )}
                    {(entry.shortcut ||
                      (active?.id === entry.id && !entry.disabled)) && (
                      <kbd className="ui-key" aria-hidden="true">
                        {entry.shortcut ?? "↵"}
                      </kbd>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {entries.length === 0 && (
            <p className="studio-jump-empty" role="status">
              No matches
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ShortcutDialog({
  close,
  restoreFocus,
}: {
  close: () => void;
  restoreFocus: () => void;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-jump-scrim" />
        <Dialog.Content
          className="studio-preview studio-jump-dialog studio-shortcut-dialog"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          <header>
            <Dialog.Title className="ui-heading">
              Keyboard shortcuts
            </Dialog.Title>
            <Dialog.Close
              className="button button-icon"
              aria-label="Close keyboard shortcuts"
            >
              <CloseIcon />
            </Dialog.Close>
          </header>
          <dl>
            {studioShortcuts.map(([label, ...keys]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  {keys.map((key) => (
                    <kbd key={key} className="ui-key">
                      {key}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
