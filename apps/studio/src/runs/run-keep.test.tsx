// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestHistory, RunKeepError, setRunKept } from "./history";
import {
  createRunClock,
  RunKeep,
  useExpiryRefresh,
  type KeepRun,
  type KeepableRun,
} from "./run-keep";

const now = Date.parse("2026-12-24T12:00:00Z");
const past = "This result is past its 24 hours. Releasing it deletes it now.";

function run(left: number, extra: Partial<KeepableRun> = {}): KeepableRun {
  return {
    id: "a",
    available: true,
    bookmarked: false,
    state: "succeeded",
    result: "r",
    expires: (now + left * 1000) / 1000,
    ...extra,
  };
}

function view(
  value: KeepableRun | null,
  offset: number | null = 0,
  keep: KeepRun = vi.fn(() => Promise.resolve()),
  onGone = vi.fn(),
) {
  const element = (next: KeepableRun | null, load = 1) => (
    <ul>
      <li>
        <RunKeep
          run={next}
          label="100 seeds"
          clock={createRunClock()}
          clockOffset={offset}
          keep={keep}
          onGone={onGone}
          load={load}
        />
        <details>
          <summary>Details</summary>
        </details>
      </li>
    </ul>
  );
  const result = render(element(value));
  return {
    keep,
    onGone,
    update: (next: KeepableRun, load?: number) =>
      result.rerender(element(next, load)),
  };
}

const confirmation = () =>
  screen.getByRole("group", { name: "Release 100 seeds" });

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("countdown", () => {
  it.each([
    [5 * 3600 + 3599, "Expires in 5 hours"],
    [3600, "Expires in 1 hour"],
    [59 * 60 + 59, "Expires in 59 minutes"],
    [60, "Expires in 1 minute"],
    [59, "Expires in less than a minute"],
    [-5, "Expires in less than a minute"],
  ])("%i seconds reads %s", (left, text) => {
    view(run(left));
    expect(screen.getByText(text).className).toBe(
      left < 3600 ? "run-keep-time is-soon" : "run-keep-time",
    );
  });

  it("follows the server clock and counts down", () => {
    view(run(2 * 3600), 3600_000);
    screen.getByText("Expires in 1 hour");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    screen.getByText("Expires in 59 minutes");
  });

  it("reads the exact time when the server time is unknown", () => {
    view(run(60), null);
    expect(screen.getByText(/^Expires Dec/u).title).toBe("");
  });

  it.each([
    ["running", { state: "running" }],
    ["paused", { state: "paused" }],
    ["expired", { available: false }],
    ["without a result", { result: null }],
  ])("shows nothing for a %s run", (_, extra) => {
    view(run(60, extra));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("keep and release", () => {
  it("disables while keeping and retries after a failure", async () => {
    let fail: (error: Error) => void = () => {};
    const keep = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    view(run(3600), 0, keep);
    await press("Keep 100 seeds");
    const busy = screen.getByRole("button", { name: "Keeping… 100 seeds" });
    expect(busy).toHaveProperty("disabled", true);
    await act(async () => {
      fail(new RunKeepError(500));
      await Promise.resolve();
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not keep this result. Try again.",
    );
    await press("Keep 100 seeds");
    expect(keep).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the expired message on the row after a 404", async () => {
    const { onGone, update } = view(
      run(3600),
      0,
      vi.fn(() => Promise.reject(new RunKeepError(404))),
    );
    await press("Keep 100 seeds");
    expect(onGone).toHaveBeenCalled();
    update(run(3600, { available: false }));
    expect(screen.getByRole("alert").textContent).toBe(
      "This result has already expired.",
    );
  });

  it("releases a run with time left without asking", async () => {
    const { keep } = view(run(60, { bookmarked: true }));
    screen.getByText("Kept until you release it");
    await press("Release 100 seeds");
    expect(keep).toHaveBeenCalledWith("a", false);
  });

  it.each([
    ["past", -1, 0, past],
    ["under a minute", 59, 0, "This result expires in less than a minute."],
    // A browser an hour slow sees an hour left; the server does not.
    ["past on a slow browser", 3000, 3600_000, past],
    ["past on a fast browser", -3600 - 1, -3600_000 + 10_000, past],
    ["unknown", 9999, null, "Studio cannot check this result’s deadline."],
  ])("asks before releasing when %s", async (_, left, offset, text) => {
    const { keep } = view(run(left, { bookmarked: true }), offset);
    await press("Release 100 seeds");
    expect(confirmation().textContent).toContain(text);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    await press("Cancel");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Release 100 seeds" }),
    );
    expect(keep).not.toHaveBeenCalled();
    await press("Release 100 seeds");
    fireEvent.keyDown(confirmation(), { key: "Escape" });
    expect(
      screen.queryByRole("group", { name: "Release 100 seeds" }),
    ).toBeNull();
    await press("Release 100 seeds");
    await press("Delete result");
    expect(keep).toHaveBeenCalledWith("a", false);
  });
});

it("refreshes at the earliest unkept deadline, then each minute", () => {
  const refresh = vi.fn();
  const runs = [run(-9, { bookmarked: true }), run(90)];
  function List() {
    useExpiryRefresh(runs, 0, refresh);
    return null;
  }
  render(<List />);
  act(() => {
    vi.advanceTimersByTime(89_000);
  });
  expect(refresh).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("never polls for kept runs", () => {
  const refresh = vi.fn();
  const runs = [run(-9, { bookmarked: true })];
  function List() {
    useExpiryRefresh(runs, 0, refresh);
    return null;
  }
  render(<List />);
  act(() => {
    vi.advanceTimersByTime(3600_000);
  });
  expect(refresh).not.toHaveBeenCalled();
});

it("reads the server clock from the Date header and reports failures", async () => {
  const body = {
    runs: [],
    measuredBytes: 0,
    reservedBytes: 0,
    ownerQuotaBytes: 0,
    installationQuotaBytes: 0,
    retentionSeconds: 86400,
  };
  const answer = (date?: string) =>
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        Response.json(body, date ? { headers: { Date: date } } : {}),
      ),
    );
  const signal = new AbortController().signal;
  answer(new Date(now + 3600_000).toUTCString());
  expect((await requestHistory(signal)).clockOffset).toBe(3600_000);
  answer("soon");
  expect((await requestHistory(signal)).clockOffset).toBeNull();
  answer();
  expect((await requestHistory(signal)).clockOffset).toBeNull();
  const fetcher = vi.fn(() =>
    Promise.resolve(new Response(null, { status: 404 })),
  );
  vi.stubGlobal("fetch", fetcher);
  await expect(setRunKept("test", "a", true)).rejects.toMatchObject({
    status: 404,
  });
  expect(fetcher).toHaveBeenCalledWith(
    "/api/generation/history/a/bookmark",
    expect.objectContaining({ body: '{"owner":"test","keep":true}' }),
  );
});

it("does not overflow the timer for a far deadline", () => {
  const refresh = vi.fn();
  const runs = [run(3_000_000)];
  function List() {
    useExpiryRefresh(runs, 0, refresh);
    return null;
  }
  render(<List />);
  act(() => {
    vi.advanceTimersByTime(120_000);
  });
  expect(refresh).not.toHaveBeenCalled();
});

describe("until the reload arrives", () => {
  const summary = () => screen.getByText("Details");

  it("offers nothing on a deleted result and keeps focus on its row", async () => {
    const { update } = view(run(-1, { bookmarked: true }));
    await press("Release 100 seeds");
    await press("Delete result");
    // The list marks it unkept before the server's answer is loaded.
    update(run(-1));
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.activeElement).toBe(summary());
    update(run(30), 2);
    screen.getByRole("button", { name: "Keep 100 seeds" });
  });

  it("offers nothing after a 404 on Keep", async () => {
    view(run(30), 0, () => Promise.reject(new RunKeepError(404)));
    await press("Keep 100 seeds");
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.activeElement).toBe(summary());
  });
});

it("closes the confirmation once the run is no longer kept", async () => {
  const { update } = view(run(-1, { bookmarked: true }));
  await press("Release 100 seeds");
  update(run(3600));
  expect(screen.queryByRole("group", { name: "Release 100 seeds" })).toBeNull();
  update(run(-1, { bookmarked: true }));
  expect(screen.queryByRole("group", { name: "Release 100 seeds" })).toBeNull();
});

it.each([
  ["kept", { bookmarked: true }],
  ["expired", { available: false }],
])("clears a failed Keep once the run is %s", async (_, extra) => {
  const { update } = view(run(3600), 0, () =>
    Promise.reject(new RunKeepError(500)),
  );
  await press("Keep 100 seeds");
  screen.getByRole("alert");
  update(run(3600, extra));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("ignores a second press before the first renders", () => {
  const keep = vi.fn(() => new Promise<void>(() => {}));
  view(run(3600), 0, keep);
  const button = screen.getByRole("button", { name: "Keep 100 seeds" });
  act(() => {
    button.click();
    button.click();
  });
  expect(keep).toHaveBeenCalledTimes(1);
});

it("is not restyled by the saved history alerts", () => {
  const css = readFileSync("src/studio/saved-history.css", "utf8");
  const selectors = [...css.matchAll(/([^{}]*\[role="alert"\][^{}]*)\{/gu)];
  expect(selectors.length).toBeGreaterThan(0);
  document.body.innerHTML =
    '<div class="studio-preview"><div class="studio-saved-controls"><p role="alert" class="run-keep-issue"></p></div></div>';
  const alert = document.querySelector("p")!;
  for (const [, selector] of selectors)
    expect(alert.matches(selector!.replace(/\/\*.*?\*\//gsu, ""))).toBe(false);
});
