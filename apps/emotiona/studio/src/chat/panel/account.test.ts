import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatState } from "../contract";
import type { Connection, Settings } from "./openrouter-client";

const signIn = "https://openrouter.test/auth?state=secret-state";
const paid = {
  id: "vendor/paid",
  name: "Vendor: Paid",
  free: false,
  promptPrice: "0.000001",
  completionPrice: "0.000002",
  requestPrice: "0",
};
const free = {
  ...paid,
  id: "vendor/free:free",
  name: "Vendor: Free",
  free: true,
};

/** The service, as far as the account goes. */
const service = {
  connection: {} as Connection,
  settings: {} as Settings,
  defaultModel: null as string | null,
  sources: [] as ChatState["sources"],
  start: { url: signIn } as unknown,
  down: new Set<string>(),
  calls: [] as string[],
  saved: [] as unknown[],
};

const member: ChatState["sources"] = [
  { source: "openrouter", state: "not-connected" },
];
const owner: ChatState["sources"] = [
  { source: "subscription", state: "off" },
  ...member,
];

function answer(path: string, init?: RequestInit): unknown {
  switch (path.replace("/api/studio/chat", "")) {
    case "":
      return { version: 1, offered: true, sources: service.sources };
    case "/openrouter":
      return service.connection;
    case "/openrouter/start":
      service.connection = { ...service.connection, attempt: "waiting" };
      return service.start;
    case "/openrouter/cancel":
      service.connection = { ...service.connection, attempt: "none" };
      return service.connection;
    case "/openrouter/disconnect":
      service.connection = {
        available: true,
        connected: false,
        attempt: "none",
      };
      return service.connection;
    case "/openrouter/settings":
      if (init?.method === "POST") {
        const saved = JSON.parse(init.body as string) as Settings;
        service.saved.push(saved);
        service.settings = saved;
      }
      return service.settings;
    case "/openrouter/models":
      return {
        defaultModel: service.defaultModel,
        addedCharacters: 9_000,
        models: [paid, free],
      };
    default:
      throw new Error(path);
  }
}

/** The tab that opens, or null when the browser blocks it. */
interface Tab {
  opener: unknown;
  closed: boolean;
  close: () => void;
  location: { replace: (url: string) => void };
}
let tab: Tab | null;
let visited: string[];
let blocked: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(service, {
    connection: { available: true, connected: false, attempt: "none" },
    settings: { model: null, privateOnly: false },
    defaultModel: paid.id,
    sources: member,
    start: { url: signIn },
    down: new Set(),
    calls: [],
    saved: [],
  });
  visited = [];
  blocked = false;
  tab = null;
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      service.calls.push(`${init?.method ?? "GET"} ${path}`);
      return Promise.resolve(
        service.down.has(path)
          ? new Response(null, { status: 503 })
          : Response.json(answer(path, init)),
      );
    }),
  );
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  vi.stubGlobal("document", document);
  const stored = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
    open: (url: string) => {
      visited.push(url);
      if (blocked) return null;
      const opened: Tab = {
        opener: "studio",
        closed: false,
        close: () => (opened.closed = true),
        location: { replace: (next) => visited.push(next) },
      };
      tab = opened;
      return opened;
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A new page: nothing is kept but the browser's storage. */
async function open(sources = member) {
  vi.resetModules();
  service.sources = sources;
  const { createChatAccount } = await import("./account");
  const account = createChatAccount(sources);
  await vi.advanceTimersByTimeAsync(0);
  return account;
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const nextPoll = () => vi.advanceTimersByTimeAsync(2_000);
const comesBack = (connection: Partial<Connection>) =>
  (service.connection = { ...service.connection, ...connection });

describe("connecting", () => {
  it("opens the tab in the press and says so once connected", async () => {
    const account = await open();
    const said = vi.fn();
    account.events.connected = said;

    void account.connect();
    // Before anything is waited for, or the browser would block it.
    expect(visited).toEqual(["about:blank"]);
    expect(tab?.opener).toBeNull();
    await flush();
    expect(visited).toEqual(["about:blank", signIn]);
    expect(account.flow.get()).toEqual({ kind: "waiting" });

    await nextPoll();
    expect(account.flow.get().kind).toBe("waiting");
    comesBack({ connected: true, attempt: "connected" });
    await nextPoll();
    expect(account.flow.get().kind).toBe("idle");
    expect(account.isConnected()).toBe(true);
    expect(said).toHaveBeenCalledOnce();

    const asked = service.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(service.calls).toHaveLength(asked);
  });

  it("asks at once when the person comes back to the tab", async () => {
    const account = await open();
    void account.connect();
    await flush();
    comesBack({ connected: true, attempt: "connected" });
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(account.isConnected()).toBe(true);
  });

  it("gives the address to press when the browser blocks the tab", async () => {
    blocked = true;
    const account = await open();
    void account.connect();
    await flush();
    expect(account.flow.get()).toEqual({ kind: "waiting", url: signIn });
    comesBack({ connected: true, attempt: "connected" });
    await nextPoll();
    expect(account.flow.get()).toEqual({ kind: "idle" });
  });

  it("refuses an address that isn't a web page", async () => {
    service.start = { url: "javascript:alert(1)" };
    const account = await open();
    void account.connect();
    await flush();
    expect(visited).toEqual(["about:blank"]);
    expect(tab?.closed).toBe(true);
    expect(account.flow.get()).toEqual({ kind: "ended", why: "not-started" });
  });

  it.each([
    ["refused", "refused"],
    ["failed", "failed"],
    ["expired", "expired"],
    ["none", "lost"],
  ] as const)("ends when the attempt is %s", async (attempt, why) => {
    const account = await open();
    void account.connect();
    await flush();
    comesBack({ attempt });
    await nextPoll();
    expect(account.flow.get()).toEqual({ kind: "ended", why });
    expect(account.isConnected()).toBe(false);
  });

  it("keeps waiting while the service can't be reached", async () => {
    const account = await open();
    void account.connect();
    await flush();
    service.down.add("/api/studio/chat/openrouter");
    await nextPoll();
    expect(account.flow.get().kind).toBe("waiting");
    service.down.clear();
    comesBack({ connected: true, attempt: "connected" });
    await nextPoll();
    expect(account.isConnected()).toBe(true);
  });

  it("can be cancelled, also while it starts", async () => {
    const account = await open();
    void account.connect();
    void account.cancel();
    await flush();
    expect(tab?.closed).toBe(true);
    expect(visited).toEqual(["about:blank"]);
    expect(account.flow.get()).toEqual({ kind: "idle" });
    expect(service.calls.at(-1)).toMatch(/cancel$/u);
    expect(service.connection.attempt).toBe("none");
  });

  it("keeps waiting, and says so, when a cancel fails", async () => {
    const account = await open();
    void account.connect();
    await flush();
    service.down.add("/api/studio/chat/openrouter/cancel");
    void account.cancel();
    await flush();
    expect(account.flow.get()).toMatchObject({
      kind: "waiting",
      cancelFailed: true,
    });
    comesBack({ attempt: "refused" });
    await nextPoll();
    expect(account.flow.get().kind).toBe("ended");
  });

  it("goes on after a reload, with nothing kept in the browser", async () => {
    comesBack({ attempt: "waiting" });
    const account = await open();
    expect(account.flow.get()).toEqual({ kind: "waiting" });
    comesBack({ connected: true, attempt: "connected" });
    await nextPoll();
    expect(account.isConnected()).toBe(true);
  });

  it("over a key that no longer works, waits for the new one", async () => {
    comesBack({ connected: true });
    const account = await open([{ source: "openrouter", state: "ready" }]);
    const before = account.route().connections;
    account.askToConnect();
    void account.connect();
    await flush();
    await nextPoll();
    // The old key still counts as connected meanwhile.
    expect(account.flow.get().kind).toBe("waiting");
    comesBack({ attempt: "connected" });
    await nextPoll();
    expect(account.flow.get().kind).toBe("idle");
    expect(account.route().connections).toBe(before + 1);
  });

  it("stops asking once its game has closed", async () => {
    const account = await open();
    void account.connect();
    await flush();
    account.dispose();
    const asked = service.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(service.calls).toHaveLength(asked);
  });
});

describe("disconnecting", () => {
  it("forgets the connection and keeps the settings and the source", async () => {
    comesBack({ connected: true });
    service.settings = { model: paid.id, privateOnly: true };
    const account = await open([
      owner[0]!,
      { source: "openrouter", state: "ready" },
    ]);
    account.choose("openrouter");
    const said = vi.fn();
    account.events.disconnected = said;
    expect(await account.disconnect()).toBe(true);
    expect(account.isConnected()).toBe(false);
    expect(account.flow.get()).toEqual({ kind: "ended", why: "disconnected" });
    expect(said).toHaveBeenCalledOnce();
    // Nothing else takes its place.
    expect(account.route()).toMatchObject({
      source: "openrouter",
      model: paid.id,
      privateOnly: true,
    });
  });

  it("closes the list of models, however the connection went", async () => {
    comesBack({ connected: true });
    const ready = [{ source: "openrouter", state: "ready" }] as const;
    const account = await open([...ready]);
    account.choosing.set("paid");
    await account.disconnect();
    expect(account.choosing.get()).toBeNull();

    // As when the key went in another tab.
    const other = await open([...ready]);
    other.choosing.set("any");
    service.sources = member;
    await other.refresh();
    expect(other.choosing.get()).toBeNull();
  });

  it("says when it failed, and stays connected", async () => {
    comesBack({ connected: true });
    const account = await open([{ source: "openrouter", state: "ready" }]);
    service.down.add("/api/studio/chat/openrouter/disconnect");
    expect(await account.disconnect()).toBe(false);
    expect(account.isConnected()).toBe(true);
  });
});

describe("the source", () => {
  it("is the account's first one until the person chooses", async () => {
    const account = await open(owner);
    expect(account.source()).toBe("subscription");
    account.choose("openrouter");
    expect(account.source()).toBe("openrouter");
    // Also after a reload, so that nothing switches it back.
    expect((await open(owner)).source()).toBe("openrouter");
  });

  it("leaves a source that the account doesn't have alone", async () => {
    (await open(owner)).choose("subscription");
    expect((await open(member)).source()).toBe("openrouter");
  });

  it("is kept until the page is left when storage is blocked", async () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    Object.assign(window, {
      localStorage: { getItem: refuse, setItem: refuse },
    });
    const account = await open(owner);
    account.choose("openrouter");
    expect(account.source()).toBe("openrouter");
  });

  it("asks nothing of OpenRouter for an account without it", async () => {
    const account = await open([{ source: "recorded", state: "ready" }]);
    expect(service.calls).toEqual([]);
    expect(account.route().source).toBeNull();
  });
});

describe("the settings", () => {
  it("are read again before a change, so another tab's stay", async () => {
    const account = await open();
    service.settings = { model: null, privateOnly: true };
    expect(await account.change({ model: paid.id })).toBe(true);
    expect(service.saved).toEqual([{ model: paid.id, privateOnly: true }]);
    expect(account.settings.get()).toEqual({
      model: paid.id,
      privateOnly: true,
    });
  });

  it("are left alone when they can't be read or saved", async () => {
    const account = await open();
    service.down.add("/api/studio/chat/openrouter/settings");
    expect(await account.change({ privateOnly: true })).toBe(false);
    expect(service.saved).toEqual([]);
    expect(account.settings.get()?.privateOnly).toBe(false);
  });

  it("tell a free model from a paid one, and say when they can't", async () => {
    service.settings = { model: paid.id, privateOnly: false };
    expect((await open()).isFree()).toBe(false);
    service.settings = { model: free.id, privateOnly: false };
    expect((await open()).isFree()).toBe(true);
    service.settings = { model: "vendor/gone", privateOnly: false };
    expect((await open()).isFree()).toBeUndefined();
  });

  it("without a choice, are those of the default model", async () => {
    const account = await open();
    expect(account.model()?.name).toBe("Vendor: Paid");
    expect(account.isFree()).toBe(false);
    expect(account.route()).toMatchObject({ model: null, free: false });
    // A free one stands in while the default isn't offered.
    service.defaultModel = free.id;
    expect((await open()).isFree()).toBe(true);
    service.defaultModel = null;
    expect((await open()).isFree()).toBeUndefined();
  });

  it("follow a default that changed, once connected and when asked again", async () => {
    const account = await open();
    expect(account.isFree()).toBe(false);
    service.defaultModel = free.id;
    void account.connect();
    await flush();
    comesBack({ connected: true, attempt: "connected" });
    await nextPoll();
    expect(account.isFree()).toBe(true);

    service.defaultModel = paid.id;
    await account.refresh();
    expect(account.isFree()).toBe(false);
    // A list that can't be read now leaves the last one.
    service.down.add("/api/studio/chat/openrouter/models");
    await account.refresh();
    expect(account.isFree()).toBe(false);
  });

  it("are read again when another model answered than expected", async () => {
    const account = await open();
    const reads = () =>
      service.calls.filter((call) => call.endsWith("/models"));
    account.answeredBy(paid.id);
    await flush();
    expect(reads()).toHaveLength(1);
    service.defaultModel = free.id;
    account.answeredBy(free.id);
    await flush();
    expect(reads()).toHaveLength(2);
    expect(account.isFree()).toBe(true);
  });
});
