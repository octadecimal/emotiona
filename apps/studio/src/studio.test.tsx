import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "./studio";
import { Playback } from "./playback";
import { onUnauthenticated } from "./auth/client";
import examples from "../../../docs/solar-ridge/service/examples.json";
import { parseRunSpec } from "./targets/service";

vi.mock("./playback", async (load) => {
  const playback = await load<typeof import("./playback")>();
  return { ...playback, Playback: vi.fn(playback.Playback) };
});

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  vi.mocked(Playback).mockClear();
});

afterEach(() => vi.unstubAllGlobals());

function stubCompleteRun(supportShortRuns = false) {
  const example = examples.find(({ name }) => name === "complete");
  if (!example?.response.body.plan) throw new Error("Missing complete run");
  const plan = {
    ...example.response.body.plan,
    // The same small trace can use the Studio's original thresholds. The
    // limiting payout has quota 2 and probability 0.094, requiring 22 draws.
    estimatedDraws: "22",
    limitingBucket: 1,
  };
  const fetch = vi.fn((path: string, request: RequestInit) => {
    if (typeof request.body !== "string") throw new Error("Missing JSON body");
    if (path === "/api/v1/search" || !request.body.includes('"poolSize":4')) {
      return new Promise<Response>(() => {});
    }
    const { budget, seed } = parseRunSpec(JSON.parse(request.body));
    if (supportShortRuns && [0, 3, 4].includes(budget)) {
      const shortPlan = { ...plan, keepPercent: budget ? 400 / budget : null };
      const empty = {
        counts: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        count: 0,
        twicePayout: 0,
        rtpPercent: null,
        hitPercent: null,
        sigma: null,
      };
      const partial = {
        counts: [2, 1, 0, 0, 0, 0, 0, 0, 0],
        count: 3,
        twicePayout: 1,
        rtpPercent: 50 / 3,
        hitPercent: 100 / 3,
        sigma: Math.sqrt(1 / 18),
      };
      return Promise.resolve(
        Response.json(
          path === "/api/v1/plan"
            ? shortPlan
            : {
                plan: shortPlan,
                candidates:
                  budget === 4
                    ? {
                        counts: [3, 1, 0, 0, 0, 0, 0, 0, 0],
                        count: 4,
                        twicePayout: 1,
                        rtpPercent: 12.5,
                        hitPercent: 25,
                        sigma: Math.sqrt(3) / 8,
                      }
                    : budget === 3
                      ? partial
                      : empty,
                retained: budget ? partial : empty,
                checks: {
                  rtp: false,
                  hitRate: false,
                  volatility: budget !== 0,
                  poolSize: false,
                  quotas: false,
                },
                drawBuckets: [0, 0, 1, 0].slice(0, budget),
                shuffledSeeds: budget ? [seed + 2, seed, seed + 1] : [],
                bucketFillAt: [
                  budget ? 2 : null,
                  null,
                  null,
                  null,
                  null,
                  null,
                  null,
                  null,
                  null,
                ],
                lastFillAt: null,
              },
        ),
      );
    }
    if (budget !== 8) return new Promise<Response>(() => {});
    return Promise.resolve(
      Response.json(
        path === "/api/v1/plan"
          ? plan
          : {
              ...example.response.body,
              plan,
              shuffledSeeds: [seed, seed + 4, seed + 1, seed + 2],
            },
      ),
    );
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function generateSmallExample(
  user: ReturnType<typeof userEvent.setup>,
  seed = "0",
) {
  await user.click(
    await screen.findByRole("button", { name: /explore solar ridge/i }),
  );
  await generateSmallRun(user, seed);
}

async function generateSmallRun(
  user: ReturnType<typeof userEvent.setup>,
  seed = "0",
) {
  for (const [label, value] of [
    ["RTP (%)", "25"],
    ["Hit rate (%)", "50"],
    ["Candidate budget", "8"],
    ["Starting seed", seed],
    ["Retained pool size", "4"],
  ] as const) {
    const field = screen.getByRole("spinbutton", { name: label });
    await user.clear(field);
    await user.type(field, value);
  }
  const generate = screen.getByRole("button", { name: "Generate" });
  await waitFor(() => expect(generate).toBeEnabled());
  await user.click(generate);
}

async function generateBudget(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
) {
  const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
  await user.clear(budget);
  await user.type(budget, value);
  const generate = screen.getByRole("button", { name: "Generate" });
  await waitFor(() => expect(generate).toBeEnabled());
  await user.click(generate);
  return screen.findByRole("heading", { name: "Selection playback" });
}

async function selectAccountAction(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  const menu = screen.getByRole("button", { name: "Account menu" });
  await user.click(menu);
  await user.click(screen.getByRole("menuitem", { name }));
  return menu;
}

describe("Studio session", () => {
  it("opens root account actions from the workspace menu and restores focus on Escape", async () => {
    const user = userEvent.setup();
    render(<Studio account={{ username: "ada", role: "root" }} />);
    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    await screen.findByRole("heading", { name: "Solar Ridge" });

    const menu = screen.getByRole("button", { name: "Account menu" });
    expect(screen.queryByRole("button", { name: "Welcome" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Accounts" })).toBeNull();
    await user.click(menu);
    expect(
      screen.getByRole("menuitem", { name: "Your account" }),
    ).toHaveFocus();
    expect(screen.getByRole("menuitem", { name: "Accounts" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(menu).toHaveFocus();
  });

  it("returns to Welcome from the header logo using the normal exit confirmation", async () => {
    const user = userEvent.setup();
    render(<Studio />);

    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    await screen.findByRole("heading", { name: "Solar Ridge" });
    await user.click(screen.getByRole("button", { name: "New game" }));
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar",
    );
    await user.click(screen.getByRole("button", { name: "Create game" }));
    await screen.findByRole("heading", { name: "Cedar" });

    await user.click(
      screen.getByRole("button", { name: "Emotiona Studio home" }),
    );
    expect(screen.getByRole("alertdialog")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Discard and return" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Emotiona Studio",
      }),
    ).toHaveFocus();
  });

  it("waits for a baseline selection, retries on request and resets when the active run changes", async () => {
    const user = userEvent.setup();
    const generateRun = stubCompleteRun();
    const requests: RequestInit[] = [];
    let resolveStale!: (response: Response) => void;
    const stale = new Promise<Response>((resolve) => {
      resolveStale = resolve;
    });
    vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
      if (path !== "/api/v1/compare") return generateRun(path, request);
      requests.push(request);
      if (requests.length === 1)
        return Promise.resolve(
          Response.json(
            {
              error: {
                code: "service_busy",
                message: "Retry after a short wait.",
                path: null,
              },
            },
            { status: 503 },
          ),
        );
      if (requests.length === 2) return stale;
      return new Promise<Response>(() => {});
    });
    render(<Studio />);
    await generateSmallExample(user);
    await screen.findByRole("heading", { name: "Selection playback" });
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
    const picker = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const first = picker.value;
    await user.click(screen.getByRole("button", { name: "Edit targets" }));
    await generateBudget(user, "8");
    const second = picker.value;
    expect(
      within(screen.getByRole("navigation", { name: "Run views" }))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Overview", "Playback", "Buckets", "Compare", "Checks"]);
    await user.click(screen.getByRole("button", { name: "Compare" }));
    expect(screen.getByRole("heading", { name: "Compare runs" })).toHaveFocus();
    const baseline = screen.getByRole("combobox", { name: "Baseline run" });
    expect(baseline).toHaveValue("");
    expect(
      within(baseline).getByRole("option", { name: "Choose a baseline" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Choose another run from this game to start comparing."),
    ).toBeVisible();
    expect(requests).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
    await user.selectOptions(baseline, first);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Retry after a short wait.",
    );
    await user.click(screen.getByRole("button", { name: "Retry comparison" }));
    expect(requests).toHaveLength(2);
    expect(requests[1]?.body).toBe(requests[0]?.body);
    await user.selectOptions(picker, first);
    const newBaseline = screen.getByRole("combobox", { name: "Baseline run" });
    expect(newBaseline).toHaveValue("");
    expect(requests[1]?.signal?.aborted).toBe(true);
    await act(async () => {
      resolveStale(Response.json({}));
      await stale;
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(requests).toHaveLength(2);
    await user.selectOptions(newBaseline, second);
    expect(requests).toHaveLength(3);
  });

  it("offers an explicit replay entry on Welcome", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: "Open replay" }),
    );
    expect(screen.getByRole("dialog", { name: "Open replay" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Open replay" })).toHaveFocus();
  });

  it("ignores a valid replay that arrives after canceling and changing games", async () => {
    const user = userEvent.setup();
    const complete = examples.find(({ name }) => name === "complete");
    if (!complete?.response.body.shuffledSeeds)
      throw new Error("Missing complete run");
    const run = complete.response.body;
    const replay = {
      gameId: "00000000-0000-4000-8000-000000000001",
      title: "Cedar",
      spec: complete.request.body,
      swaps: [],
      fingerprint: "a".repeat(64),
    };
    const bundle = {
      schemaVersion: 1,
      engineVersion: 1,
      kind: "pool",
      ...replay,
      shuffledSeeds: run.shuffledSeeds,
      checks: run.checks,
    };
    const file = new File([JSON.stringify(bundle)], "pool.json", {
      type: "application/json",
    });
    let completeRequest!: (response: Response) => void;
    const late = new Promise<Response>((resolve) => {
      completeRequest = resolve;
    });
    const fetch = vi.fn((path: string, request: RequestInit) => {
      if (path !== "/api/v1/replay") return new Promise<Response>(() => {});
      expect(request.body).toBe(JSON.stringify(bundle));
      return late;
    });
    vi.stubGlobal("fetch", fetch);
    render(<Studio />);
    const open = await screen.findByRole("button", { name: "Open replay" });
    await user.click(open);
    await user.upload(screen.getByLabelText("Emotiona JSON file"), file);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(open).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Create your game" }));
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar{Enter}",
    );
    await screen.findByRole("heading", { name: "Cedar" });
    await act(async () => {
      completeRequest(Response.json({ ...replay, run }));
      await late;
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Run" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Cedar" })).toBeVisible();
  });

  it("shows the five check verdicts and both edits when budget is below pool", async () => {
    const user = userEvent.setup();
    stubCompleteRun(true);
    render(<Studio />);
    await generateSmallExample(user);
    await user.click(
      await screen.findByRole("button", { name: "Edit targets" }),
    );
    await generateBudget(user, "3");
    await user.click(screen.getByRole("button", { name: "Checks" }));
    const checks = screen.getByRole("group", { name: "Check results" });
    for (const label of [
      "RTP",
      "Hit rate",
      "Volatility",
      "Retained count",
      "Bucket quotas",
    ])
      expect(within(checks).getByText(label, { exact: true })).toBeVisible();
    expect(
      screen.getByText(/each draw can retain at most one seed/i),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit budget" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Edit pool size" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Export diagnostic JSON" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: /experiment/i })).toBeNull();
  });

  it("opens a bucket, finds a seed across buckets and replays its original draw", async () => {
    const user = userEvent.setup();
    stubCompleteRun();
    render(<Studio />);
    await generateSmallExample(user);
    await user.click(await screen.findByRole("button", { name: "Buckets" }));
    const lookup = screen.getByRole("textbox", { name: "Find seed" });
    lookup.focus();
    await user.keyboard("6{Enter}");
    expect(screen.getByRole("combobox", { name: "Payout bucket" })).toHaveValue(
      "1",
    );
    expect(
      screen.getByRole("button", { name: "Replay draw for seed 6" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Replay draw for seed 6" }),
    );
    expect(
      screen.getByRole("heading", { name: "Selection playback" }),
    ).toHaveFocus();
    expect(screen.getByRole("slider", { name: "Candidate draw" })).toHaveValue(
      "7",
    );
    expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  });

  it("starts on Welcome and creates a personal game with a trimmed name", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Emotiona Studio",
      }),
    ).toBeVisible();
    expect(screen.getByText(/reload/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Create your game" }));
    const name = screen.getByRole("textbox", { name: "Game name" });
    expect(name).toHaveFocus();
    expect(name).toHaveValue("");
    await user.type(name, "   {Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(/enter a game name/i);
    expect(name).toHaveFocus();

    await user.clear(name);
    await user.type(name, "  Solar Ridge  {Enter}");
    const heading = await screen.findByRole("heading", { name: "Solar Ridge" });
    expect(heading).toHaveFocus();
    expect(heading.textContent).toBe("Solar Ridge");
    expect(screen.queryByText("Example")).toBeNull();
  });

  it("preserves a personal game when discarding or replacing it is canceled", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: "Create your game" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar{Enter}",
    );
    const heading = await screen.findByRole("heading", { name: "Cedar" });
    const newGame = screen.getByRole("button", { name: "New game" });

    await user.click(newGame);
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(heading).toBeVisible();
    expect(newGame).toHaveFocus();

    await user.click(newGame);
    await user.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    expect(screen.getByRole("textbox", { name: "Game name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(heading).toBeVisible();
    expect(newGame).toHaveFocus();

    const welcome = screen.getByRole("button", {
      name: "Emotiona Studio home",
    });
    await user.click(welcome);
    expect(screen.getByRole("alertdialog")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Discard and return" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Emotiona Studio",
      }),
    ).toHaveFocus();
  });

  it("shows Solar Ridge as a labeled example that can be left without a warning", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    expect(
      await screen.findByRole("heading", { name: "Solar Ridge" }),
    ).toBeVisible();
    expect(screen.getByRole("banner")).toHaveTextContent("Solar Ridge");
    expect(
      screen.getByRole("spinbutton", { name: "Candidate budget" }),
    ).toHaveValue(500000);
    expect(screen.getByText("Example")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "New game" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Game name" })).toHaveValue("");
  });

  it("posts the submitted targets and opens the resulting trace in Playback", async () => {
    const user = userEvent.setup();
    const fetch = stubCompleteRun();
    render(<Studio />);
    await generateSmallExample(user);
    expect(
      await screen.findByRole("heading", { name: "Selection playback" }),
    ).toHaveFocus();
    const request = fetch.mock.calls.find(
      ([path]) => path === "/api/v1/runs",
    )?.[1];
    expect(request).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: expect.any(AbortSignal) as unknown,
    });
    if (typeof request?.body !== "string") throw new Error("Missing run body");
    expect(JSON.parse(request.body) as unknown).toEqual({
      seed: 0,
      budget: 8,
      poolSize: 4,
      rtpPercent: 25,
      hitPercent: 50,
      volatility: "medium",
      quotas: { mode: "fitted" },
      thresholds: [0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1],
    });
    await user.click(screen.getByRole("button", { name: "Skip to end" }));
    expect(screen.getByRole("slider", { name: "Candidate draw" })).toHaveValue(
      "8",
    );
    expect(screen.getByText(/Pool filled at draw 5/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open bucket <1×" }));
    expect(screen.getByRole("heading", { name: "Buckets" })).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Payout bucket" })).toHaveValue(
      "1",
    );
    expect(
      screen.queryByRole("button", { name: "Start experiment" }),
    ).toBeNull();
  });

  it("opens the registered bucket and experiment for the selected run ID", async () => {
    const user = userEvent.setup();
    const openBucket = vi.fn<(runId: string, bucketId: number) => void>();
    const startExperiment = vi.fn<(sourceRunId: string) => void>();
    stubCompleteRun();
    render(<Studio actions={{ openBucket, startExperiment }} />);
    await screen.findByRole("heading", { name: "Welcome to Emotiona Studio" });
    expect(
      screen.queryByRole("button", { name: /open bucket|start experiment/i }),
    ).toBeNull();

    await generateSmallExample(user);
    const picker = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const firstId = picker.value;
    expect(firstId).not.toBe("");
    const firstOpen = vi.mocked(Playback).mock.lastCall?.[0].onOpenBucket;
    if (!firstOpen) throw new Error("Missing the first run bucket action");
    await user.click(screen.getByRole("button", { name: "Open bucket <1×" }));
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(openBucket).toHaveBeenLastCalledWith(firstId, 1);
    expect(startExperiment).toHaveBeenLastCalledWith(firstId);

    await user.click(screen.getByRole("button", { name: "Edit targets" }));
    expect(screen.getByRole("heading", { name: "Targets" })).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: /open bucket|start experiment/i }),
    ).toBeNull();
    const generate = screen.getByRole("button", { name: "Generate" });
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    await screen.findByRole("heading", { name: "Selection playback" });

    const secondId = picker.value;
    expect(secondId).not.toBe(firstId);
    act(() => firstOpen(0));
    expect(openBucket).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Open bucket 1–2×" }));
    expect(openBucket).toHaveBeenLastCalledWith(secondId, 2);
    await user.selectOptions(picker, firstId);
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(startExperiment).toHaveBeenLastCalledWith(firstId);
  });

  it("opens the selected run's experiment and returns to its Playback", async () => {
    const user = userEvent.setup();
    const runTransport = stubCompleteRun();
    const requests: RequestInit[] = [];
    let finish!: (response: Response) => void;
    const stale = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
      if (path !== "/api/v1/search") return runTransport(path, request);
      requests.push(request);
      if (requests.length > 1) return stale;
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: "service_busy",
              message: "Retry after a short wait.",
              path: null,
            },
          },
          { status: 503 },
        ),
      );
    });
    render(<Studio />);
    await generateSmallExample(user);
    const picker = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const sourceId = picker.value;
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(
      screen.getByRole("heading", { name: "Test changed odds" }),
    ).toHaveFocus();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Retry after a short wait.",
    );
    expect(requests).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Retry experiment" }));
    expect(requests).toHaveLength(2);
    expect(requests[1]?.body).toBe(requests[0]?.body);
    await user.click(
      screen.getByRole("button", { name: "Back to source run" }),
    );
    expect(requests[1]?.signal?.aborted).toBe(true);
    await act(async () => {
      finish(Response.json({}));
      await stale;
    });
    expect(picker).toHaveValue(sourceId);
    expect(
      screen.getByRole("heading", { name: "Selection playback" }),
    ).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retries swaps manually and keeps each run's edits and pending requests separate", async () => {
    const user = userEvent.setup();
    const startExperiment = vi.fn<(sourceRunId: string) => void>();
    const generateRun = stubCompleteRun();
    const swapped = () =>
      Response.json({
        shuffledSeeds: [3, 4, 1, 2],
        fingerprint:
          "91053d5a2b7a918689a78ea9302c7628530587c4278539703404d54207d18061",
      });
    let resolveStale!: (response: Response) => void;
    const stale = new Promise<Response>((resolve) => {
      resolveStale = resolve;
    });
    let pendingSignal: AbortSignal | null | undefined;
    let attempts = 0;
    vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
      if (path !== "/api/v1/swaps") return generateRun(path, request);
      if (typeof request.body !== "string")
        throw new Error("Missing JSON swap body");
      expect(JSON.parse(request.body) as unknown).toMatchObject({
        spec: { seed: 0, budget: 8 },
        swaps: [{ retainedSeed: 0, replacementSeed: 3 }],
      });
      attempts++;
      if (attempts === 1) {
        return Promise.resolve(
          Response.json(
            {
              error: {
                code: "service_busy",
                message: "Retry after a short wait.",
                path: null,
              },
            },
            { status: 503 },
          ),
        );
      }
      if (attempts === 2) {
        pendingSignal = request.signal;
        return stale;
      }
      return Promise.resolve(swapped());
    });

    render(<Studio actions={{ startExperiment }} />);
    await generateSmallExample(user);
    const picker = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const firstId = picker.value;
    await user.click(screen.getByRole("button", { name: "Edit targets" }));
    const generate = screen.getByRole("button", { name: "Generate" });
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    await screen.findByRole("heading", { name: "Selection playback" });
    const secondId = picker.value;
    await user.selectOptions(picker, firstId);
    await user.click(screen.getByRole("button", { name: "Buckets" }));
    await user.click(screen.getByRole("button", { name: "Retained" }));
    await user.click(
      screen.getByRole("button", { name: "Select retained seed 0" }),
    );
    await user.click(screen.getByRole("button", { name: "Discarded" }));
    await user.click(
      screen.getByRole("button", { name: "Select discarded seed 3" }),
    );
    const swap = screen.getByRole("button", { name: "Swap seeds" });
    await user.click(swap);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Retry after a short wait",
    );
    expect(swap).toHaveFocus();
    expect(attempts).toBe(1);
    await user.keyboard("{Enter}");
    expect(swap).toHaveAttribute("aria-disabled", "true");
    await user.selectOptions(picker, secondId);
    expect(pendingSignal?.aborted).toBe(true);
    await act(async () => {
      resolveStale(swapped());
      await stale;
    });
    expect(screen.queryByRole("option", { name: /Edited/ })).toBeNull();
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.selectOptions(picker, firstId);
    expect(screen.getByRole("button", { name: "Discarded" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Swap seeds" }));
    expect(
      await screen.findByRole("option", { name: /Run 1 · Edited/ }),
    ).toBeInTheDocument();
    expect(picker.value).toBe(firstId);
    await user.click(screen.getByRole("button", { name: "Playback" }));
    const start = screen.getByRole("button", { name: "Start experiment" });
    await user.click(start);
    const dialog = screen.getByRole("alertdialog", {
      name: "Search from the original run?",
    });
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toHaveFocus();
    expect(startExperiment).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    await waitFor(() => expect(start).toHaveFocus());
    expect(startExperiment).not.toHaveBeenCalled();
    await user.selectOptions(picker, secondId);
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(startExperiment).toHaveBeenCalledExactlyOnceWith(secondId);
    await user.selectOptions(picker, firstId);
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    await user.click(
      screen.getByRole("button", { name: "Use original run for search" }),
    );
    expect(startExperiment.mock.calls).toEqual([[secondId], [firstId]]);
  });

  it("opens live Overview with exact fill and sampling history and dispatches selected bucket IDs", async () => {
    const user = userEvent.setup();
    const openBucket = vi.fn<(runId: string, bucketId: number) => void>();
    stubCompleteRun();
    render(<Studio actions={{ openBucket }} />);
    await generateSmallExample(user, "17");
    await screen.findByRole("heading", { name: "Selection playback" });
    const navigation = screen.getByRole("navigation", { name: "Run views" });
    const [overview, playback, buckets, checks] =
      within(navigation).getAllByRole("button");
    expect(overview).toHaveAccessibleName("Overview");
    expect(playback).toHaveAccessibleName("Playback");
    expect(buckets).toHaveAccessibleName("Buckets");
    expect(checks).toHaveAccessibleName("Checks");
    expect(within(navigation).getAllByRole("button")).toHaveLength(4);
    expect(playback).toHaveAttribute("aria-current", "page");
    overview?.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { name: "Overview" })).toHaveFocus();
    expect(overview).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(
      screen.getAllByRole("heading", { name: "Solar Ridge" }),
    ).toHaveLength(1);
    const picker = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    expect(screen.getByRole("main")).not.toHaveTextContent(picker.value);
    const verification = screen.getByRole("region", { name: "Verification" });
    expect(verification).toHaveTextContent("Targets met");
    expect(verification).toHaveTextContent("Estimated draws to fill22");
    expect(verification).toHaveTextContent("Actual draw at last fill5");
    const convergence = screen.getByRole("region", { name: "RTP convergence" });
    expect(convergence).toHaveTextContent("Candidate draw order");
    expect(convergence).toHaveTextContent("Shuffled retained sampling order");
    await user.click(
      within(convergence).getByText("Convergence data", {
        selector: "summary",
      }),
    );
    expect(
      within(convergence).getByRole("row", { name: "2 0.00% 25.00%" }),
    ).toBeVisible();
    expect(
      within(convergence).getByRole("row", { name: "8 25.00% —" }),
    ).toBeVisible();

    const distribution = screen.getByRole("region", {
      name: "Payout distribution",
    });
    await user.click(
      within(distribution).getByRole("button", { name: /^<1× distribution/ }),
    );
    await user.click(
      within(distribution).getByText("Bucket data", { selector: "summary" }),
    );
    await user.click(
      within(distribution).getByRole("button", { name: "Select 0× bucket" }),
    );
    expect(openBucket.mock.calls).toEqual([
      [picker.value, 1],
      [picker.value, 0],
    ]);
    await user.click(screen.getByRole("button", { name: "Tighten budget" }));
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    expect(budget).toHaveValue(8);
    expect(budget).toHaveFocus();
  });

  it("offers a single experiment for a feasible short run and edits both targets from below-pool history", async () => {
    const user = userEvent.setup();
    const startExperiment = vi.fn<(runId: string) => void>();
    stubCompleteRun(true);
    render(<Studio actions={{ startExperiment }} />);
    await generateSmallExample(user);
    await screen.findByRole("heading", { name: "Selection playback" });
    const picker = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const completeId = picker.value;

    await user.click(screen.getByRole("button", { name: "Edit targets" }));
    await generateBudget(user, "4");
    const feasibleId = picker.value;
    await user.click(screen.getByRole("button", { name: "Overview" }));
    const feasible = screen.getByRole("region", {
      name: "1 seed short across 1 bucket",
    });
    expect(
      screen.getAllByRole("button", { name: "Start experiment" }),
    ).toHaveLength(1);
    await user.click(
      within(feasible).getByRole("button", { name: "Start experiment" }),
    );
    expect(startExperiment.mock.calls).toEqual([[feasibleId]]);
    await user.click(screen.getByRole("button", { name: /^<1× distribution/ }));
    const detail = screen.getByRole("group", { name: "Selected bucket" });
    expect(screen.getByRole("heading", { name: "Buckets" })).toHaveFocus();
    expect(detail).toHaveTextContent("<1× bucket");
    expect(detail).toHaveTextContent("1 (25%)");
    expect(detail).toHaveTextContent("1 (33.333%)");
    expect(picker.value).toBe(feasibleId);

    await user.click(screen.getByRole("button", { name: "Overview" }));
    const distribution = screen.getByRole("region", {
      name: "Payout distribution",
    });
    await user.click(
      within(distribution).getByText("Bucket data", { selector: "summary" }),
    );
    await user.click(
      within(distribution).getByRole("button", { name: "Select 0× bucket" }),
    );
    expect(
      screen.getByRole("group", { name: "Selected bucket" }),
    ).toHaveTextContent("0× bucket");
    expect(picker.value).toBe(feasibleId);

    await user.click(screen.getByRole("button", { name: "Overview" }));
    await user.click(screen.getByRole("button", { name: "Increase budget" }));
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    expect(budget).toHaveFocus();
    expect(budget).toHaveValue(4);
    expect(
      screen.getByRole("list", { name: "Bucket deficits" }),
    ).toHaveTextContent("<1× needs 1 more");
    await generateBudget(user, "3");
    const belowPoolId = picker.value;
    expect(screen.getByRole("button", { name: "Playback" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(screen.getByRole("button", { name: "Overview" }));
    await user.selectOptions(picker, feasibleId);
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("button", { name: "Start experiment" }),
    ).toBeVisible();
    await user.selectOptions(picker, completeId);
    expect(
      screen.getByRole("button", { name: "Tighten budget" }),
    ).toBeVisible();
    await user.selectOptions(picker, belowPoolId);
    expect(
      screen.getByText(/each draw supplies at most one seed/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Start experiment" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reduce pool size" }));
    const pool = screen.getByRole("spinbutton", { name: "Retained pool size" });
    expect(pool).toHaveFocus();
    expect(pool).toHaveValue(4);
    expect(
      screen.getByRole("spinbutton", { name: "Candidate budget" }),
    ).toHaveValue(3);
    expect(
      screen.getByRole("list", { name: "Bucket deficits" }),
    ).toHaveTextContent("<1× needs 1 more");
    expect(
      within(picker).getAllByRole("option", { name: /Example · Run / }),
    ).toHaveLength(3);
  });

  it("returns from the default experiment to the source Overview and keeps unavailable history explicit", async () => {
    const user = userEvent.setup();
    const fetch = stubCompleteRun(true);
    render(<Studio actions={{}} />);
    await generateSmallExample(user);
    await screen.findByRole("heading", { name: "Selection playback" });
    await user.click(screen.getByRole("button", { name: "Edit targets" }));
    await generateBudget(user, "4");
    const picker = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const sourceId = picker.value;
    await user.click(screen.getByRole("button", { name: "Overview" }));
    const start = screen.getAllByRole("button", { name: "Start experiment" });
    expect(start).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(
      screen.getByRole("heading", { name: "Test changed odds" }),
    ).toHaveFocus();
    expect(
      within(screen.getByRole("navigation", { name: "Run views" })).getByText(
        "Optimize",
      ),
    ).toHaveAttribute("aria-current", "page");
    const searches = fetch.mock.calls.filter(
      ([path]) => path === "/api/v1/search",
    );
    expect(searches).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: "Back to source run" }),
    );
    expect(picker).toHaveValue(sourceId);
    expect(searches[0]?.[1].signal?.aborted).toBe(true);
    expect(
      screen.getByRole("button", { name: "Overview", current: "page" }),
    ).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Increase budget" }));
    await generateBudget(user, "0");
    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByText("Sampling history unavailable.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^0× distribution/ }));
    const detail = screen.getByRole("group", { name: "Selected bucket" });
    expect(detail).toHaveTextContent("Candidates0 (Unavailable)");
    expect(detail).toHaveTextContent("Retained0 (Unavailable)");
    expect(detail).toHaveTextContent("Kept in bucketUnavailable");
  });

  it("keeps the user in Targets after stale or failed responses and retries on request", async () => {
    const user = userEvent.setup();
    const success = stubCompleteRun();
    let resolveStale!: (response: Response) => void;
    const stale = new Promise<Response>((resolve) => {
      resolveStale = resolve;
    });
    let firstRequest: RequestInit | undefined;
    let runAttempts = 0;
    vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
      if (path === "/api/v1/runs") {
        runAttempts++;
        if (runAttempts === 1) {
          firstRequest = request;
          return stale;
        }
        if (runAttempts === 2) return Promise.reject(new Error("offline"));
      }
      return success(path, request);
    });

    render(<Studio />);
    await generateSmallExample(user);
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    await user.clear(budget);
    await user.type(budget, "8");
    if (!firstRequest) throw new Error("Missing the first run request");
    expect(firstRequest.signal?.aborted).toBe(true);
    const staleResponse = await success("/api/v1/runs", firstRequest);
    await act(async () => {
      resolveStale(staleResponse);
      await stale;
    });
    expect(
      screen.queryByRole("heading", { name: "Selection playback" }),
    ).toBeNull();

    const generate = screen.getByRole("button", { name: "Generate" });
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /connection and retry/i,
    );
    expect(budget).toHaveValue(8);
    expect(screen.queryByRole("combobox", { name: "Run" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry generation" }));
    expect(
      await screen.findByRole("heading", { name: "Selection playback" }),
    ).toHaveFocus();
    expect(
      screen.getAllByRole("option", { name: /Example · Run / }),
    ).toHaveLength(1);
  });
});

describe("Studio sign-out", () => {
  it("signs out directly from the example", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    render(
      <Studio
        account={{ username: "ada", role: "root" }}
        onSignOut={onSignOut}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    await selectAccountAction(user, "Sign out");
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before discarding a personal game", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    render(
      <Studio
        account={{ username: "ada", role: "root" }}
        onSignOut={onSignOut}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Create your game" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar{Enter}",
    );
    await screen.findByRole("heading", { name: "Cedar" });
    const menu = await selectAccountAction(user, "Sign out");
    expect(
      screen.getByRole("alertdialog", { name: "Discard Cedar and sign out?" }),
    ).toBeVisible();
    expect(onSignOut).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onSignOut).not.toHaveBeenCalled();
    expect(menu).toHaveFocus();
    await selectAccountAction(user, "Sign out");
    await user.click(
      screen.getByRole("button", { name: "Discard and sign out" }),
    );
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("shows no sign-out control without an account", async () => {
    render(<Studio />);
    await screen.findByRole("heading", { name: /Welcome to/ });
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("reports 401 from a run request", async () => {
    const user = userEvent.setup();
    const listener = vi.fn();
    const off = onUnauthenticated(listener);
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        Response.json(
          { error: { code: "unauthenticated", message: "x", path: null } },
          { status: 401 },
        ),
      ),
    );
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    await waitFor(() => expect(listener).toHaveBeenCalled());
    off();
  });

  it("reports an expired Compare session through the shared auth listener", async () => {
    const user = userEvent.setup();
    const expired = vi.fn();
    const unsubscribe = onUnauthenticated(expired);
    const runTransport = stubCompleteRun();
    vi.stubGlobal("fetch", (path: string, request: RequestInit) =>
      path === "/api/v1/compare"
        ? Promise.resolve(
            Response.json(
              {
                error: {
                  code: "unauthenticated",
                  message: "Sign in again.",
                  path: null,
                },
              },
              { status: 401 },
            ),
          )
        : runTransport(path, request),
    );
    try {
      render(<Studio />);
      await generateSmallExample(user);
      await screen.findByRole("heading", { name: "Selection playback" });
      const picker = screen.getByRole<HTMLSelectElement>("combobox", {
        name: "Run",
      });
      const first = picker.value;
      await user.click(screen.getByRole("button", { name: "Edit targets" }));
      await generateBudget(user, "8");
      await user.click(screen.getByRole("button", { name: "Compare" }));
      expect(expired).not.toHaveBeenCalled();
      await user.selectOptions(
        screen.getByRole("combobox", { name: "Baseline run" }),
        first,
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Sign in again.",
      );
      expect(expired).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("offers export before personal sign-out and reports an expired export session", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    const expired = vi.fn();
    const unsubscribe = onUnauthenticated(expired);
    const runTransport = stubCompleteRun();
    const fetch = vi.fn((path: string, request: RequestInit) =>
      path === "/api/v1/export"
        ? Promise.resolve(
            Response.json(
              {
                error: {
                  code: "unauthenticated",
                  message: "Sign in again.",
                  path: null,
                },
              },
              { status: 401 },
            ),
          )
        : runTransport(path, request),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      render(
        <Studio
          account={{ username: "ada", role: "root" }}
          onSignOut={onSignOut}
        />,
      );
      await user.click(
        await screen.findByRole("button", { name: "Create your game" }),
      );
      await user.type(
        screen.getByRole("textbox", { name: "Game name" }),
        "Cedar{Enter}",
      );
      await generateSmallRun(user);
      await screen.findByRole("heading", { name: "Selection playback" });
      const menu = await selectAccountAction(user, "Sign out");
      const dialog = screen.getByRole("alertdialog", {
        name: "Discard Cedar and sign out?",
      });
      const exportPool = within(dialog).getByRole("button", {
        name: "Export pool JSON",
      });
      expect(fetch.mock.calls.some(([path]) => path === "/api/v1/export")).toBe(
        false,
      );
      await user.click(exportPool);
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Sign in again.",
      );
      expect(expired).toHaveBeenCalledTimes(1);
      expect(onSignOut).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      expect(menu).toHaveFocus();
      expect(screen.getByRole("combobox", { name: "Run" })).toBeVisible();
      await selectAccountAction(user, "Sign out");
      await user.click(
        screen.getByRole("button", { name: "Discard and sign out" }),
      );
      expect(onSignOut).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("reports an expired replay session through the existing auth listener", async () => {
    const user = userEvent.setup();
    const expired = vi.fn();
    const unsubscribe = onUnauthenticated(expired);
    vi.stubGlobal("fetch", (path: string) => {
      expect(path).toBe("/api/v1/replay");
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: "unauthenticated",
              message: "Sign in again.",
              path: null,
            },
          },
          { status: 401 },
        ),
      );
    });
    try {
      render(<Studio />);
      await user.click(
        await screen.findByRole("button", { name: "Open replay" }),
      );
      await user.upload(
        screen.getByLabelText("Emotiona JSON file"),
        new File(["{}"], "pool.json", { type: "application/json" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Sign in again.",
      );
      expect(expired).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });
});

describe("Studio account entries", () => {
  it("shows Accounts and Your account to root", async () => {
    render(
      <Studio
        account={{ username: "ada", role: "root" }}
        onSignOut={vi.fn()}
      />,
    );
    const nav = await screen.findByRole("navigation", { name: "Account" });
    expect(within(nav).getByRole("button", { name: "Accounts" })).toBeVisible();
    expect(
      within(nav).getByRole("button", { name: "Your account" }),
    ).toBeVisible();
    expect(within(nav).getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  it("shows only Your account to members", async () => {
    render(
      <Studio
        account={{ username: "bob", role: "member" }}
        onSignOut={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Your account" });
    expect(screen.queryByRole("button", { name: "Accounts" })).toBeNull();
  });

  it("shows neither without an account", async () => {
    render(<Studio />);
    await screen.findByRole("heading", { name: /Welcome to/ });
    expect(screen.queryByRole("button", { name: "Accounts" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Your account" })).toBeNull();
  });

  it("keeps a personal game while visiting Accounts and Your account", async () => {
    const user = userEvent.setup();
    render(
      <Studio
        account={{ username: "ada", role: "root" }}
        onSignOut={vi.fn()}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Create your game" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar{Enter}",
    );
    await screen.findByRole("heading", { name: "Cedar" });
    await selectAccountAction(user, "Accounts");
    await screen.findByRole("heading", { name: "Accounts" });
    expect(screen.queryByRole("button", { name: "New game" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Guided tour" })).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Your account" }));
    await screen.findByRole("heading", { name: "Your account" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));
    expect(await screen.findByRole("heading", { name: "Cedar" })).toBeVisible();
  });
});

describe("Studio account pages keep the workspace", () => {
  async function keepsRunsThrough(entry: "Your account" | "Accounts") {
    const user = userEvent.setup();
    stubCompleteRun();
    render(
      <Studio
        account={{ username: "ada", role: "root" }}
        onSignOut={vi.fn()}
      />,
    );
    await generateSmallExample(user);
    const picker = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    const runId = picker.value;
    await user.click(screen.getByRole("button", { name: "Buckets" }));
    expect(screen.getByRole("heading", { name: "Buckets" })).toBeVisible();

    await selectAccountAction(user, entry);
    await screen.findByRole("heading", { name: entry });
    expect(screen.queryByRole("combobox", { name: "Run" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));

    const back = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Run",
    });
    expect(back.value).toBe(runId);
    expect(screen.getAllByRole("option", { name: /Run 1/ })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Buckets" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Solar Ridge" })).toHaveFocus();
  }

  it("keeps generated runs and the selected view through Your account", () =>
    keepsRunsThrough("Your account"));

  it("keeps generated runs and the selected view through Accounts", () =>
    keepsRunsThrough("Accounts"));
});

describe("Studio hides a running workspace", () => {
  const motion = ["requestAnimationFrame", "cancelAnimationFrame"] as const;
  const root = { username: "ada", role: "root" } as const;

  afterEach(() => vi.useRealTimers());

  it("pauses playback while an account page is open", async () => {
    vi.useFakeTimers({ toFake: [...motion] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubCompleteRun();
    render(<Studio account={root} onSignOut={vi.fn()} />);
    await generateSmallExample(user);
    const slider = await screen.findByRole<HTMLInputElement>("slider", {
      name: "Candidate draw",
    });
    await act(() => vi.advanceTimersByTimeAsync(400));
    const before = slider.value;
    expect(Number(before)).toBeGreaterThan(0);
    expect(Number(before)).toBeLessThan(8);

    await selectAccountAction(user, "Your account");
    await screen.findByRole("heading", { name: "Your account" });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));
    expect(
      await screen.findByRole("slider", { name: "Candidate draw" }),
    ).toHaveValue(before);
  });

  it("pauses a running Optimize generation while an account page is open", async () => {
    vi.useFakeTimers({
      toFake: [...motion, "setInterval", "clearInterval"],
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const runs = stubCompleteRun();
    vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
      if (path !== "/api/v1/search") return runs(path, request);
      const spec = JSON.parse(
        typeof request.body === "string" ? request.body : "{}",
      ) as {
        poolSize: number;
        quotas: { counts: number[] };
        thresholds: number[];
      };
      return Promise.resolve(Response.json(searchFor(spec)));
    });
    render(<Studio account={root} onSignOut={vi.fn()} />);
    await generateSmallExample(user);
    await user.click(
      await screen.findByRole("button", { name: "Start experiment" }),
    );
    await screen.findByRole("heading", { name: "Test changed odds" });
    const generation = await screen.findByText(/^\d+ \/ 32$/u);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    const before = generation.textContent;
    expect(before).not.toBe("0 / 32");

    await selectAccountAction(user, "Your account");
    await screen.findByRole("heading", { name: "Your account" });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));
    expect(await screen.findByText(/^\d+ \/ 32$/u)).toHaveTextContent(
      before ?? "",
    );
  });
});

function searchFor(spec: {
  poolSize: number;
  quotas: { counts: number[] };
  thresholds: number[];
}) {
  const { poolSize } = spec;
  const counts = spec.quotas.counts;
  const first = counts.findIndex((count) => count > 0);
  const candidate = (thresholds: number[]) => {
    let limitingBucket = first;
    let score = Infinity;
    for (const [bucket, quota] of counts.entries()) {
      if (quota === 0) continue;
      const probability =
        (thresholds[bucket] ?? 0) - (thresholds[bucket - 1] ?? 0);
      const bucketScore = (poolSize * probability) / quota;
      if (bucketScore < score) {
        score = bucketScore;
        limitingBucket = bucket;
      }
    }
    return {
      score,
      estimatedDraws: String(Math.ceil(poolSize / score)),
      limitingBucket,
      thresholds,
    };
  };
  // Keep every originally drawable bucket drawable, but favour the quotas.
  const tail = 0.0005;
  const share = (1 - tail * (counts.length - 2)) / 2;
  let cumulative = 0;
  const improved = candidate(
    counts.map((_, bucket) => {
      cumulative += bucket < 2 ? share : tail;
      return bucket === counts.length - 1 ? 1 : cumulative;
    }),
  );
  let proportionalTotal = 0;
  const proportional = {
    score: 1,
    estimatedDraws: String(poolSize),
    limitingBucket: first,
    thresholds: counts.map((count) => {
      proportionalTotal += count;
      return proportionalTotal / poolSize;
    }),
  };
  return {
    generations: Array.from({ length: 33 }, (_, generation) => ({
      generation,
      candidate: generation === 0 ? candidate(spec.thresholds) : improved,
    })),
    selected: { generation: 32, candidate: improved },
    proportional,
  };
}
