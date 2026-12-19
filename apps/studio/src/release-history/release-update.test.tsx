import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import { Studio } from "../studio";
import { StudioPreviewHost } from "../studio-preview/host";
import type { StudioRegistry } from "../studio-preview/registry";
import { ReleaseUpdate } from "./release-update";
import { ReleaseVersion } from "./release-version";

const { loaded, incoming } = vi.hoisted(() => {
  const entry = (sha: string, version: string, summary: string) => ({
    sha: sha.repeat(40),
    version,
    date: "2026-12-14",
    summary,
    subjects: ["First change", "Second change"],
  });
  const older = entry("0", "0.8.0", "An older release");
  const current = entry("1", "0.9.0", "The running release");
  const between = entry("2", "0.9.1", "Clarify the guide");
  const newest = entry("3", "0.10.0", "Improve Studio");
  return {
    loaded: { runtimeDigest: "1".repeat(64), entries: [current, older] },
    incoming: {
      runtimeDigest: "2".repeat(64),
      entries: [newest, between, current, older],
    },
  };
});

vi.mock("./running-release", () => ({
  runningBuildKind: "release",
  runningRelease: loaded,
  refreshNeedsRetry: false,
}));

vi.mock("../tour/Guide", () => ({
  Guide: ({ onFinish }: { onFinish: () => void }) => (
    <button type="button" onClick={onFinish}>
      Finish
    </button>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function delayedResponse() {
  let resolve!: (response: Response) => void;
  const response = new Promise<Response>((done) => {
    resolve = done;
  });
  return { response, resolve };
}

async function event(type: string) {
  await act(() => {
    window.dispatchEvent(new Event(type));
    return Promise.resolve();
  });
}

async function finishPending(
  pending: ReturnType<typeof delayedResponse>,
  value: object,
) {
  await act(() => {
    pending.resolve(Response.json(value));
    return pending.response;
  });
}

async function welcome() {
  render(<Studio account={{ username: "test", role: "member" }} />);
  await screen.findByRole("heading", { name: /Welcome to Emotiona Studio/ });
}

const latest = {
  ...incoming,
  entries: [
    {
      sha: "4".repeat(40),
      version: "0.10.1",
      date: "2026-12-14",
      summary: "Improve the server",
      subjects: ["Improve the server"],
    },
    ...incoming.entries,
  ],
};

it("requires a refresh on Welcome and shows the complete prefix in numeric version order", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(incoming)));
  render(<Studio account={{ username: "test", role: "member" }} />);

  const update = await screen.findByRole("alertdialog", {
    name: "Update available",
  });
  expect(
    within(update)
      .getAllByRole("article")
      .map((row) => row.textContent),
  ).toEqual([
    "v0.10.0 Improve Studio 2 commitsCommitFirst changeSecond change",
    "v0.9.1 Clarify the guide 2 commitsCommitFirst changeSecond change",
  ]);
  expect(
    within(update).getByRole("button", { name: "Refresh Emotiona" }),
  ).toBeVisible();
});

it("retains the running label through metadata-only deployments and withdraws on a runtime revert", async () => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({ ...incoming, runtimeDigest: loaded.runtimeDigest }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...latest, runtimeDigest: loaded.runtimeDigest }),
    )
    .mockResolvedValueOnce(Response.json(latest))
    .mockResolvedValueOnce(
      Response.json({ ...latest, runtimeDigest: loaded.runtimeDigest }),
    );
  vi.stubGlobal("fetch", fetch);
  await welcome();
  await event("focus");
  expect(
    screen.getByRole("button", { name: "v0.9.0 changelog" }),
  ).toBeVisible();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await event("online");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("v0.10.1");
  await event("pageshow");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("preserves an offer through outages and unrelated histories but withdraws a confirmed rollback", async () => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(latest))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ ...incoming, entries: incoming.entries.slice(0, 2) }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...loaded, entries: loaded.entries.slice(1) }),
    );
  vi.stubGlobal("fetch", fetch);
  await welcome();
  await screen.findByRole("alertdialog");
  await event("focus");
  await event("online");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("v0.10.1");
  await event("pageshow");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it.each([
  { trigger: /changelog/, title: "Changelog" },
  { trigger: "Open replay", title: "Open replay" },
  { trigger: "Create your game", title: "Create your game" },
  { trigger: "Help", title: "How Emotiona builds slot math" },
])("waits for the $title dialog to close", async ({ trigger, title }) => {
  const pending = delayedResponse();
  vi.stubGlobal("fetch", () => pending.response);
  const user = userEvent.setup();
  await welcome();
  await user.click(screen.getByRole("button", { name: trigger }));
  await screen.findByRole("dialog", { name: title });
  await finishPending(pending, incoming);
  expect(
    screen.queryByRole("alertdialog", { name: "Update available" }),
  ).toBeNull();
  await user.keyboard("{Escape}");
  expect(
    await screen.findByRole("alertdialog", { name: "Update available" }),
  ).toBeVisible();
});

it("waits for the active game even when account pages hide the workspace", async () => {
  const pending = delayedResponse();
  vi.stubGlobal("fetch", (path: string) =>
    path === "/api/changelog"
      ? pending.response
      : Promise.reject(new Error("offline")),
  );
  const user = userEvent.setup();
  await welcome();
  await user.click(screen.getByRole("button", { name: /Explore Solar Ridge/ }));
  await screen.findByRole("heading", { name: "Solar Ridge" });
  await user.click(screen.getByRole("button", { name: "Account menu" }));
  await user.click(screen.getByRole("menuitem", { name: "Your account" }));
  const back = await screen.findByRole("button", { name: /back/i });
  await finishPending(pending, incoming);
  expect(screen.getByRole("status")).toHaveTextContent(
    "after returning to Welcome",
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.click(back);
  await user.click(
    await screen.findByRole("button", { name: "Emotiona Studio home" }),
  );
  expect(
    await screen.findByRole("alertdialog", { name: "Update available" }),
  ).toBeVisible();
});

it("rechecks on click, reviews a changed activation, then navigates once with the original URL data", async () => {
  const replace = vi.fn();
  vi.stubGlobal("location", {
    href: "https://emotiona.test/?recovery=a%20b#selection",
    replace,
  });
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(incoming))
    .mockResolvedValueOnce(Response.json(latest))
    .mockResolvedValueOnce(Response.json(latest));
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  await welcome();
  const refresh = await screen.findByRole("button", {
    name: "Refresh Emotiona",
  });
  await user.click(refresh);
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "The latest release is now v0.10.1",
  );
  expect(replace).not.toHaveBeenCalled();
  await user.click(refresh);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith(
    expect.stringMatching(
      /^https:\/\/emotiona\.test\/\?recovery=a%20b&_emotiona_refresh=v1:4+:[\d.]+:2+:[a-f0-9-]+#selection$/,
    ),
  );
});

it("keeps the page intact on session expiry and stops all later checks", async () => {
  const replace = vi.fn();
  vi.stubGlobal("location", { replace });
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(incoming))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  const expired = vi.fn();
  const unsubscribe = onUnauthenticated(expired);
  try {
    await welcome();
    await screen.findByRole("alertdialog");
    await event("focus");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await event("online");
    await event("pageshow");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(expired).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: /Welcome to Emotiona Studio/ }),
    ).toBeVisible();
  } finally {
    unsubscribe();
  }
});

it("keeps the guided sample active after Finish and waits for Return to studio", async () => {
  const pending = delayedResponse();
  vi.stubGlobal("fetch", (path: string) =>
    path === "/api/changelog"
      ? pending.response
      : Promise.reject(new Error("offline")),
  );
  const user = userEvent.setup();
  await welcome();
  await user.click(
    screen.getByRole("button", { name: /Take the guided tour/ }),
  );
  await finishPending(pending, incoming);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Finish" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Return to studio" }));
  expect(
    await screen.findByRole("alertdialog", { name: "Update available" }),
  ).toBeVisible();
});

it("aborts confirmation if sign-out makes Welcome unsafe and does not act on the late response", async () => {
  const recheck = delayedResponse();
  const replace = vi.fn();
  vi.stubGlobal("location", { replace });
  const fetch = vi
    .fn<(_path: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(incoming))
    .mockReturnValueOnce(recheck.response);
  vi.stubGlobal("fetch", fetch);
  const account = { username: "test", role: "member" } as const;
  const user = userEvent.setup();
  const studio = render(<Studio account={account} />);
  await user.click(
    await screen.findByRole("button", { name: "Refresh Emotiona" }),
  );
  studio.rerender(<Studio account={account} signingOut />);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fetch.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  await finishPending(recheck, incoming);
  expect(replace).not.toHaveBeenCalled();
  studio.rerender(<Studio account={account} />);
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "Could not verify the update. Try again.",
  );
});

it("times out a hung poll, deduplicates visible events and recovers after reconnecting", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  const first = delayedResponse();
  const fetch = vi
    .fn<(_path: string, init: RequestInit) => Promise<Response>>()
    .mockReturnValueOnce(first.response)
    .mockResolvedValueOnce(Response.json(incoming));
  vi.stubGlobal("fetch", fetch);
  render(<Studio account={{ username: "test", role: "member" }} />);
  await event("focus");
  await event("online");
  await event("pageshow");
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  await event("online");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("v0.10.0");
  await finishPending(first, loaded);
  expect(screen.getByRole("alertdialog")).toHaveTextContent("v0.10.0");
});

it("waits three visible minutes and checks on visibility return", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  const spy = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  try {
    const fetch = vi.fn(() => Promise.resolve(Response.json(loaded)));
    vi.stubGlobal("fetch", fetch);
    render(<Studio account={{ username: "test", role: "member" }} />);
    await act(() => vi.advanceTimersByTimeAsync(179_999));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenCalledTimes(2);
    spy.mockReturnValue("hidden");
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      return Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(360_000));
    await event("focus");
    expect(fetch).toHaveBeenCalledTimes(2);
    spy.mockReturnValue("visible");
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      return Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    spy.mockRestore();
  }
});

const previewRegistry: StudioRegistry<number> = {
  capabilities: new Set(),
  decode: Number,
  modes: () => [],
  sources: [
    {
      id: "starter",
      name: "Starter",
      label: "Start draft",
      kind: "template",
      input: () => 0,
    },
  ],
  editors: { game: { requires: [], View: () => null } },
  panels: {},
};

function PreviewWithRelease() {
  const [changelogOpen, setChangelogOpen] = useState(false);
  return (
    <StudioPreviewHost
      registry={previewRegistry}
      viewer="test"
      releaseVersion={<ReleaseVersion onOpenChange={setChangelogOpen} />}
      renderReleaseUpdate={(safe) => (
        <ReleaseUpdate safe={safe && !changelogOpen} />
      )}
    >
      <div />
    </StudioPreviewHost>
  );
}

it("defers a 1.x update while in a draft or viewing Changelog and prompts on Welcome", async () => {
  const user = userEvent.setup();
  let feed = loaded;
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(feed)));
  const view = render(<PreviewWithRelease />);
  try {
    await screen.findByRole("heading", { name: "Emotiona Studio" });
    await user.click(screen.getByRole("button", { name: "v0.9.0 changelog" }));
    expect(screen.getByRole("dialog", { name: "Changelog" })).toBeVisible();

    feed = incoming;
    await event("online");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText(/after returning to Welcome/)).toBeVisible();

    await user.keyboard("{Escape}");
    expect(
      await screen.findByRole("alertdialog", { name: "Update available" }),
    ).toBeVisible();

    // Revert the update, open a 1.x draft, then activate an update while editing.
    feed = loaded;
    await event("online");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Start draft" }));
    await screen.findByRole("heading", { name: "Game configuration" });
    expect(
      screen.getByRole("button", { name: "v0.9.0 changelog" }),
    ).toBeVisible();

    feed = incoming;
    await event("online");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText(/after returning to Welcome/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Studio home" }));
    expect(
      await screen.findByRole("alertdialog", { name: "Update available" }),
    ).toBeVisible();
  } finally {
    view.unmount();
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
  }
});
