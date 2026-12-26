// The account's model sources: which one answers, connecting OpenRouter and its
// settings. It holds no React, and it outlives the panel, so a sign-in goes on
// while the chat is closed. Nothing here changes source, model or account by
// itself.

import { signal } from "../../model/draft";
import type { ChatRequest, ChatState } from "../contract";
import { fetchChatState } from "./client";
import * as openrouter from "./openrouter-client";
import type { Connection, Model, Offer, Settings } from "./openrouter-client";
import { rememberedSource, rememberSource } from "./source-choice";
import type { SourceName } from "./source-choice";

const pollEvery = 2_000;

/** What the connect panel shows. Idle shows it only without a connection. */
export type Flow =
  | { readonly kind: "idle" }
  /** The person asked to connect again. */
  | { readonly kind: "asked" }
  | {
      readonly kind: "waiting";
      /** The address to press, when the browser blocked the new tab. */
      readonly url?: string;
      readonly cancelling?: boolean;
      readonly cancelFailed?: boolean;
    }
  | {
      readonly kind: "ended";
      readonly why:
        | "refused"
        | "failed"
        | "expired"
        /** The attempt is gone, as after a restart of the service. */
        | "lost"
        | "not-started"
        | "disconnected";
    };

const idle: Flow = { kind: "idle" };

/** What a message is sent with. A failure keeps it, to see what changed since. */
export interface Route extends Settings {
  readonly source: ChatRequest["source"];
  /** How often the account connected, because a new key is a change too. */
  readonly connections: number;
  /** Whether a free model answers, as far as the list told. */
  readonly free?: boolean | undefined;
}

/**
 * Opened in the press itself, before anything is waited for, because a browser
 * blocks it later. The page in it can't reach Studio.
 */
function openTab(): Window | null {
  const tab = window.open("about:blank", "_blank");
  if (!tab || tab.closed) return null;
  tab.opener = null;
  return tab;
}

export function createChatAccount(initial: ChatState["sources"]) {
  const sources = signal(initial);
  const picked = signal<SourceName | null>(rememberedSource());
  const flow = signal<Flow>(idle);
  /** Null until read, or when they can't be. */
  const settings = signal<Settings | null>(null);
  const offer = signal<Offer | "failed" | null>(null);
  /** The list of models is open: on one kind, or on the one in use. */
  const choosing = signal<"paid" | "free" | "any" | null>(null);
  // It would otherwise open by itself once connected again.
  sources.subscribe(() => {
    if (!isConnected()) choosing.set(null);
  });
  const events: {
    connected?: () => void;
    disconnected?: () => void;
  } = {};

  let connections = 0;
  /** The latest sign-in. An older one's answers are ignored. */
  let turn = 0;
  let starting: Promise<string | undefined> | undefined;
  let saving: Promise<unknown> = Promise.resolve();
  let wake = () => {};

  const has = (source: SourceName) =>
    sources.get().some((entry) => entry.source === source);
  const isConnected = () =>
    sources
      .get()
      .some(
        ({ source, state }) => source === "openrouter" && state === "ready",
      );

  function list(): Offer | null {
    const read = offer.get();
    return read === "failed" ? null : read;
  }

  const find = (id: string | null | undefined): Model | undefined =>
    list()?.models.find((model) => model.id === id);

  const defaultModel = () => find(list()?.defaultModel);

  /** Who answers the next message, or undefined when that isn't known. */
  function model(): Model | undefined {
    const chosen = settings.get();
    if (!chosen) return undefined;
    return chosen.model === null ? defaultModel() : find(chosen.model);
  }

  /** The person's choice, or the account's first source. */
  function source(): ChatState["sources"][number]["source"] | null {
    const choice = picked.get();
    return choice && has(choice) ? choice : (sources.get()[0]?.source ?? null);
  }

  function setConnected(connected: boolean) {
    if (!has("openrouter") || connected === isConnected()) return;
    sources.set(
      sources
        .get()
        .map((entry) =>
          entry.source === "openrouter"
            ? { ...entry, state: connected ? "ready" : "not-connected" }
            : entry,
        ),
    );
  }

  async function loadSettings() {
    const read = await openrouter.readSettings();
    if (read) settings.set(read);
    // Only the list says which model is the default now, and which are free.
    await loadOffer();
  }

  /** Reads the list. The last one stays when that fails. */
  async function loadOffer() {
    const read = await openrouter.readOffer();
    offer.set(read ?? offer.get() ?? "failed");
  }

  /** Two seconds, or less when the person comes back to this tab. */
  const pause = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", back);
        resolve();
      };
      const back = () => {
        if (document.visibilityState === "visible") done();
      };
      const timer = setTimeout(done, pollEvery);
      document.addEventListener("visibilitychange", back);
      wake = done;
    });

  /** Shows what became of an attempt. `connected` says it, not the attempt. */
  async function settle({ connected, attempt }: Connection) {
    const mine = turn;
    const before = isConnected();
    setConnected(connected);
    if (!connected || (before && attempt !== "connected")) {
      flow.set({
        kind: "ended",
        why:
          attempt === "refused" || attempt === "failed" || attempt === "expired"
            ? attempt
            : "lost",
      });
      return;
    }
    connections += 1;
    await loadSettings();
    if (mine !== turn) return;
    flow.set(idle);
    events.connected?.();
  }

  async function poll(mine: number) {
    for (;;) {
      await pause();
      if (mine !== turn) return;
      const state = await openrouter.readConnection();
      if (mine !== turn) return;
      if (state && state.attempt !== "waiting") return settle(state);
    }
  }

  async function connect() {
    if (starting) return;
    const mine = ++turn;
    const tab = openTab();
    flow.set({ kind: "waiting" });
    starting = openrouter.startConnecting();
    const url = await starting;
    starting = undefined;
    if (mine !== turn) {
      tab?.close();
      return;
    }
    if (!url) {
      tab?.close();
      flow.set({ kind: "ended", why: "not-started" });
      return;
    }
    if (tab && !tab.closed) tab.location.replace(url);
    else flow.set({ kind: "waiting", url });
    await poll(mine);
  }

  async function cancel() {
    const shown = flow.get();
    if (shown.kind !== "waiting" || shown.cancelling) return;
    const mine = ++turn;
    wake();
    flow.set({ ...shown, cancelling: true, cancelFailed: false });
    // A start that is on its way would begin a new attempt after the cancel.
    await starting;
    const state = await openrouter.cancelConnecting();
    if (mine !== turn) return;
    if (!state) {
      flow.set({ ...shown, cancelling: false, cancelFailed: true });
      return poll(mine);
    }
    // It may have connected just before.
    if (state.connected && !isConnected()) return settle(state);
    flow.set(idle);
  }

  /** False when it failed, and the account is still connected. */
  async function disconnect(): Promise<boolean> {
    const state = await openrouter.disconnect();
    if (!state) return false;
    turn += 1;
    wake();
    setConnected(state.connected);
    flow.set({ kind: "ended", why: "disconnected" });
    events.disconnected?.();
    return true;
  }

  /**
   * Changes the stored settings. They are read first, so that a change made in
   * another tab, such as private models only, isn't undone.
   */
  function change(next: Partial<Settings>): Promise<boolean> {
    const changed = saving.then(async () => {
      const now = await openrouter.readSettings();
      const saved = now && (await openrouter.saveSettings({ ...now, ...next }));
      if (saved) settings.set(saved);
      return saved !== undefined;
    });
    saving = changed;
    return changed;
  }

  async function refresh() {
    const abort = new AbortController();
    const [state] = await Promise.all([
      fetchChatState(abort.signal),
      ...(has("openrouter") ? [loadSettings()] : []),
    ]);
    if (state?.offered) sources.set(state.sources);
  }

  /** A sign-in that was going when the page loaded goes on. */
  async function resume() {
    const mine = turn;
    const [state] = await Promise.all([
      openrouter.readConnection(),
      loadSettings(),
    ]);
    if (mine !== turn || !state) return;
    setConnected(state.connected);
    if (state.attempt !== "waiting") return;
    flow.set({ kind: "waiting" });
    await poll(mine);
  }
  if (has("openrouter")) void resume();

  return {
    sources,
    picked,
    flow,
    settings,
    offer,
    choosing,
    events,
    has,
    isConnected,
    source,
    route: (): Route => {
      const chosen = source();
      return {
        source: chosen === "recorded" ? null : chosen,
        model: settings.get()?.model ?? null,
        privateOnly: settings.get()?.privateOnly ?? false,
        connections,
        free: model()?.free,
      };
    },
    model,
    defaultModel,
    /** Another model than expected answered, so what is known is out of date. */
    answeredBy: (id: string | null) => {
      if (id !== model()?.id) void loadSettings();
    },
    /** Whether that model is free, or undefined when that isn't known. */
    isFree: () => model()?.free,
    choose(next: SourceName) {
      rememberSource(next);
      picked.set(next);
    },
    /** Shows the connect panel, also over a key that no longer works. */
    askToConnect() {
      if (flow.get().kind !== "waiting") flow.set({ kind: "asked" });
    },
    dismiss() {
      if (flow.get().kind !== "waiting") flow.set(idle);
    },
    connect,
    cancel,
    disconnect,
    change,
    refresh,
    loadOffer,
    dispose() {
      turn += 1;
      wake();
    },
  };
}

export type ChatAccount = ReturnType<typeof createChatAccount>;
