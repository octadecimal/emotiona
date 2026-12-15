import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "./studio";
import { Playback } from "./playback";
import examples from "../../../docs/solar-ridge/service/examples.json";

vi.mock("./playback", async (load) => {
  const playback = await load<typeof import("./playback")>();
  return { ...playback, Playback: vi.fn(playback.Playback) };
});

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  vi.mocked(Playback).mockClear();
});

afterEach(() => vi.unstubAllGlobals());

function stubCompleteRun() {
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
    if (!request.body.includes('"poolSize":4')) {
      return new Promise<Response>(() => {});
    }
    return Promise.resolve(
      Response.json(
        path === "/api/v1/plan" ? plan : { ...example.response.body, plan },
      ),
    );
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function generateSmallExample(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: /explore solar ridge/i }),
  );
  for (const [label, value] of [
    ["RTP (%)", "25"],
    ["Hit rate (%)", "50"],
    ["Candidate budget", "8"],
    ["Starting seed", "0"],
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

describe("Studio session", () => {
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

    const welcome = screen.getByRole("button", { name: "Welcome" });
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
    expect(screen.getByRole("banner")).toHaveTextContent("Example");
    expect(
      screen.getByRole("spinbutton", { name: "Candidate budget" }),
    ).toHaveValue(500000);
    expect(screen.getAllByText("Example")).toHaveLength(2);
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
    expect(
      screen.queryByRole("button", { name: "Start experiment" }),
    ).toBeNull();
    await user.selectOptions(picker, secondId);
    await user.click(screen.getByRole("button", { name: "Start experiment" }));
    expect(startExperiment).toHaveBeenCalledExactlyOnceWith(secondId);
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
