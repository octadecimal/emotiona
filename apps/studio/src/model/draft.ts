import { useSyncExternalStore } from "react";
import type { Stage } from "./registry";

export function signal<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(this: void, next: T) {
      if (Object.is(value, next)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

interface Signal<T> {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
}

export function useStudioValue<T>(source: Signal<T>): T {
  return useSyncExternalStore(source.subscribe, source.get);
}

export function useStudioSelector<T, Value>(
  source: Signal<T>,
  select: (value: T) => Value,
): Value {
  return useSyncExternalStore(source.subscribe, () => select(source.get()));
}

export interface StudioSelection {
  readonly kind: string;
  readonly id: string;
}

interface Revision<Draft> {
  readonly id: number;
  readonly label: string;
  readonly value: Draft;
  readonly before: Draft;
}

export function createStudioDraft<Draft>(
  initial: Draft,
  decode: (input: unknown) => Draft,
  initialMode: string,
) {
  const startingRevision: Revision<Draft> = {
    id: 0,
    label: "Opened draft",
    value: initial,
    before: initial,
  };
  const revision = signal(startingRevision);
  const history = signal<{
    readonly labels: readonly string[];
    readonly position: number;
  }>({
    labels: [startingRevision.label],
    position: 0,
  });
  const dirty = signal(false);
  const pending = signal(false);
  let pendingEditor: Stage | undefined;
  let discardInput: (() => void) | undefined;
  const estimatesStale = signal(false);
  const selection = signal<StudioSelection | null>(null);
  const mode = signal(initialMode);
  let estimatedRevision: Revision<Draft> | undefined;
  let savedValue = initial;
  let revisions = [startingRevision];
  let position = 0;
  let nextId = 1;
  let finishEdit: (() => void) | undefined;

  function show(next: Revision<Draft>) {
    revision.set(next);
    dirty.set(next.value !== savedValue);
    estimatesStale.set(
      estimatedRevision !== undefined && next !== estimatedRevision,
    );
  }

  function publishHistory() {
    history.set({ labels: revisions.map((entry) => entry.label), position });
  }

  function setPending(value: boolean, editor?: Stage, discard?: () => void) {
    pendingEditor = value ? editor : undefined;
    discardInput = value ? discard : undefined;
    pending.set(value);
  }

  function beginEdit(label: string) {
    finishEdit?.();
    const before = revision.get();
    function complete(commit: boolean) {
      if (finishEdit !== commitEdit) return;
      finishEdit = undefined;
      const after = revision.get();
      if (!commit) {
        show(before);
      } else if (after !== before) {
        revisions = [...revisions.slice(0, position + 1), after];
        position += 1;
        publishHistory();
      }
    }
    const commitEdit = () => complete(true);
    finishEdit = commitEdit;
    return {
      active: () => finishEdit === commitEdit,
      update(change: (value: Draft) => unknown) {
        if (finishEdit !== commitEdit) return;
        const current = revision.get();
        const input = change(current.value);
        if (input === current.value) return;
        if (input === before.value) {
          show(before);
          return;
        }
        show({
          id: nextId++,
          label,
          before: before.value,
          value: decode(input),
        });
      },
      commit: commitEdit,
      cancel: () => complete(false),
    };
  }

  return {
    revision: revision as Signal<Revision<Draft>>,
    history: history as Signal<ReturnType<typeof history.get>>,
    dirty: dirty as Signal<boolean>,
    pending: pending as Signal<boolean>,
    pendingEditor: () => pendingEditor,
    ownsPending: (discard: () => void) => discardInput === discard,
    setPending,
    discardPending() {
      finishEdit?.();
      discardInput?.();
      setPending(false);
    },
    estimatesStale: estimatesStale as Signal<boolean>,
    selection: selection as Signal<StudioSelection | null>,
    mode: mode as Signal<string>,
    select: selection.set,
    setMode: mode.set,
    beginEdit,
    finishEdit: () => finishEdit?.(),
    markSaved(value: Draft) {
      savedValue = value;
      dirty.set(revision.get().value !== savedValue);
    },
    edit(label: string, change: (value: Draft) => unknown) {
      const transaction = beginEdit(label);
      try {
        transaction.update(change);
        transaction.commit();
      } catch (error) {
        transaction.cancel();
        throw error;
      }
    },
    undo(this: void) {
      finishEdit?.();
      const previous = revisions[position - 1];
      if (!previous) return;
      position -= 1;
      show(previous);
      publishHistory();
    },
    redo(this: void) {
      finishEdit?.();
      const next = revisions[position + 1];
      if (!next) return;
      position += 1;
      show(next);
      publishHistory();
    },
    recordEstimate(estimated: Revision<Draft>) {
      estimatedRevision = estimated;
      estimatesStale.set(estimated !== revision.get());
    },
  };
}

export type StudioDraft<Draft> = ReturnType<typeof createStudioDraft<Draft>>;
