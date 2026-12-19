import { memo } from "react";
import { useStudioSelector, useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import {
  activeWagerMode,
  enabledWagerModes,
  formatWagerMultiple,
} from "../model/wager-modes";
import type { DraftWagerMode } from "../model/wager-modes";

interface WagerDraftShape {
  readonly wagerModes?: readonly DraftWagerMode[];
  readonly activeWagerModeId?: string;
}

const emptyModes: readonly DraftWagerMode[] = Object.freeze([]);

function readWagerShape(value: unknown): WagerDraftShape | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value;
}

function selectEnabledWagerModes(revision: {
  readonly value: unknown;
}): readonly DraftWagerMode[] {
  const shape = readWagerShape(revision.value);
  if (!shape) return emptyModes;
  return enabledWagerModes(shape);
}

function selectActiveWagerModeId(revision: {
  readonly value: unknown;
}): string | undefined {
  const shape = readWagerShape(revision.value);
  if (!shape) return undefined;
  return activeWagerMode(shape)?.id;
}

function WagerModeSwitcherInner<Draft>({
  draft,
}: {
  readonly draft: StudioDraft<Draft>;
}) {
  const modes = useStudioSelector(draft.revision, selectEnabledWagerModes);
  const activeId = useStudioSelector(draft.revision, selectActiveWagerModeId);
  const pending = useStudioValue(draft.pending);

  if (modes.length === 0) return null;

  function selectMode(nextId: string | undefined, label: string) {
    if (draft.pending.get() || activeId === nextId) return;
    draft.finishEdit();
    draft.edit(`Switch wager mode to ${label}`, (current) => {
      if (typeof current !== "object" || current === null) return current;
      const copy = { ...(current as Record<string, unknown>) };
      if (nextId === undefined) {
        delete copy.activeWagerModeId;
      } else {
        copy.activeWagerModeId = nextId;
      }
      return copy;
    });
  }

  return (
    <div
      className="studio-wager-switcher"
      role="group"
      aria-label="Active wager mode"
      data-tour="wager-mode-switcher"
    >
      <span className="studio-wager-switcher-label">Wager mode</span>
      <div className="studio-wager-switcher-pills">
        <button
          type="button"
          className="studio-wager-pill"
          aria-pressed={activeId === undefined}
          disabled={pending}
          onClick={() => selectMode(undefined, "Base · 1×")}
        >
          Base · 1×
        </button>
        {modes.map((mode) => {
          const pillText = `${mode.label} · ${formatWagerMultiple(mode.cost)}`;
          return (
            <button
              key={mode.id}
              type="button"
              className="studio-wager-pill"
              aria-pressed={activeId === mode.id}
              disabled={pending}
              onClick={() => selectMode(mode.id, pillText)}
            >
              {pillText}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const WagerModeSwitcher = memo(WagerModeSwitcherInner) as <
  Draft,
>(props: {
  readonly draft: StudioDraft<Draft>;
}) => ReturnType<typeof WagerModeSwitcherInner>;
