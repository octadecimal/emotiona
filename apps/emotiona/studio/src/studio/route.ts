import { readStage } from "../model/registry";
import type { Stage, StudioStageSection } from "../model/registry";

const stageKey = "studio-preview";
const sectionKey = "studio-section";
const savedKey = "studio-draft";
const draftKey = "emotionaStudioPreviewDraft";
const positionKey = "emotionaStudioRoutePosition";

type Items = readonly StudioStageSection[];

const slug = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/gu, "-");

/** What the address says for a section. A stage's first one goes without. */
export function sectionParam(items: Items, id: string): string | undefined {
  return id === items[0]?.id ? undefined : slug(id);
}

/** The section an address names, or the stage's first one. */
export function readSection(
  items: Items,
  param: string | null,
): string | undefined {
  return (items.find(({ id }) => slug(id) === param) ?? items[0])?.id;
}

/** Where an open draft is. */
export interface StudioRoute {
  readonly stage: Stage;
  readonly section?: string | undefined;
  readonly draftId: string;
  readonly savedId: string | undefined;
}

function readState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return typeof state === "object" && state ? { ...state } : {};
}

function readPosition(): number | undefined {
  const position = readState()[positionKey];
  return typeof position === "number" ? position : undefined;
}

/** What the current history entry says to show. */
export function readEntry() {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  return {
    pathname,
    opensDraft: params.has(stageKey),
    stage: readStage(params.get(stageKey)),
    section: params.get(sectionKey),
    savedId: params.get(savedKey),
    draftId: readState()[draftKey],
    /** Whether the address names anything of Studio's, even if unknown. */
    named: [stageKey, sectionKey, savedKey].some((key) => params.has(key)),
  };
}

export type StudioEntry = ReturnType<typeof readEntry>;

/** Writes Studio's entries, and returns to one the member may not leave yet. */
export function createStudioHistory() {
  // The place of the entry on screen among the entries Studio wrote.
  let position = readPosition() ?? 0;
  // Set while the browser returns to that entry.
  let hold: { timer?: number; corrected: boolean } | null = null;
  let onEnd = () => {};

  function release() {
    window.clearTimeout(hold?.timer);
    hold = null;
  }

  function end() {
    release();
    onEnd();
  }

  function goBackTo(corrected: boolean) {
    const now = readPosition();
    const delta = now === undefined ? position || 1 : position - now;
    if (!delta) return hold ? end() : undefined;
    release();
    // The browser can refuse this too, so the hold can't wait for it forever.
    hold = { corrected, timer: window.setTimeout(end, 1000) };
    window.history.go(delta);
  }

  /** Gives the entry on screen its place, unless it has one. */
  function mark() {
    if (readPosition() !== undefined) return;
    try {
      window.history.replaceState(
        { ...readState(), [positionKey]: position },
        "",
      );
    } catch {
      // The next write gives it a place.
    }
  }

  return {
    mark,
    /** Shows a route in the address, or Home. False if the browser refuses. */
    write(
      route?: StudioRoute,
      method: "pushState" | "replaceState" = "replaceState",
      pathname?: string,
    ): boolean {
      const url = new URL(window.location.href);
      if (pathname) url.pathname = pathname;
      for (const [key, value] of [
        [stageKey, route?.stage],
        [sectionKey, route?.section],
        [savedKey, route?.savedId],
      ] as const)
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      const state = readState();
      const now = readPosition();
      const push = method === "pushState";
      const next = (now ?? position) + Number(push);
      if (
        push ||
        now === undefined ||
        url.href !== window.location.href ||
        state[draftKey] !== route?.draftId
      )
        try {
          window.history[method](
            { ...state, [draftKey]: route?.draftId, [positionKey]: next },
            "",
            url,
          );
        } catch {
          // Browsers limit how often a page may do this.
          return false;
        }
      position = next;
      return true;
    },
    /** Takes the place of an entry that Back or Forward reached. */
    adopt() {
      position = readPosition() ?? 0;
      mark();
    },
    /** Returns to the entry on screen after Back or Forward left it. */
    stay: () => goBackTo(false),
    held: () => hold !== null,
    /** True if a popstate belongs to a return, so nothing else should act. */
    arrived(): boolean {
      if (!hold) return false;
      if (readPosition() === position) {
        end();
        return true;
      }
      if (hold.corrected) {
        release();
        return false;
      }
      // Another press came first. Correct it once the presses stop.
      window.clearTimeout(hold.timer);
      hold.timer = window.setTimeout(() => goBackTo(true), 100);
      return true;
    },
    release,
    /** Runs when a return ends, but not when `release` ends it. */
    onEnd(listener: () => void) {
      onEnd = listener;
    },
  };
}
