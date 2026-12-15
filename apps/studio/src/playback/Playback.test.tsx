import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Playback } from "./Playback";
import type { PlaybackShortage } from "./Playback";

const { playSuccessChime } = vi.hoisted(() => ({
  playSuccessChime: vi.fn(),
}));
vi.mock("./success-chime", () => ({
  activateSuccessChime: vi.fn(),
  playSuccessChime,
}));

const run = {
  startingSeed: 100,
  targetRtp: 200 / 3,
  payouts: [0, 2],
  quotas: [2, 1],
  bucketIndices: [0, 1, 1, 0, 1, 0],
};

beforeEach(() => {
  // jsdom has no way to configure the operating system's motion preference.
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media === "(prefers-reduced-motion: reduce)",
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => vi.unstubAllGlobals());

it("credits an explicit play and pause but leaves focus and natural completion uncredited", async () => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });
  try {
    const host = document.createElement("div");
    const finish = vi.fn();
    render(
      <Playback
        run={run}
        guidedControls={host}
        guidedTask={{ action: "pause", complete: finish }}
      />,
    );
    const controls = within(host);
    const slider = controls.getByRole("slider", { name: "Candidate draw" });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(slider).toHaveValue("0");
    fireEvent.click(controls.getByRole("button", { name: "Resume" }));
    fireEvent.focus(slider);
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(controls.getByRole("button", { name: "Resume" }));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(slider).toHaveValue("6");
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(controls.getByRole("button", { name: "Replay" }));
    fireEvent.click(controls.getByRole("button", { name: "Pause" }));
    expect(finish).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("Paused at draw 0"),
      0,
    );
  } finally {
    vi.useRealTimers();
  }
});

it("stops guided playback and withholds completion when the attempt is cancelled", async () => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });
  try {
    const host = document.createElement("div");
    const complete = vi.fn();
    const attempt = new AbortController();
    render(
      <Playback
        run={run}
        guidedControls={host}
        guidedTask={{ action: "pause", complete, signal: attempt.signal }}
      />,
    );
    const controls = within(host);
    fireEvent.click(controls.getByRole("button", { name: "Resume" }));
    expect(controls.getByRole("button", { name: "Pause" })).toBeEnabled();
    act(() => attempt.abort());
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(controls.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(
      controls.getByRole("slider", { name: "Candidate draw" }),
    ).toHaveValue("0");
    expect(complete).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each([0, 6])(
  "jumps to zero fill from draw %s and advances only from fill",
  (initialDraw) => {
    const zeroAfterFill = { ...run, bucketIndices: [0, 1, 1, 0, 0, 1] };
    const host = document.createElement("div");
    const jump = vi.fn();
    const advance = vi.fn();
    const { rerender } = render(
      <Playback
        run={zeroAfterFill}
        initialDraw={initialDraw}
        guidedControls={host}
        guidedTask={{ action: "jump", complete: jump }}
      />,
    );
    const controls = within(host);
    const slider = controls.getByRole("slider", { name: "Candidate draw" });
    const jumpButton = controls.getByRole("button", {
      name: "Jump to 0× fill",
    });
    fireEvent.click(jumpButton);
    expect(slider).toHaveValue("4");
    expect(jump).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/draw 4.*2 zeros kept/i),
      4,
    );

    rerender(
      <Playback
        run={zeroAfterFill}
        initialDraw={initialDraw}
        guidedControls={host}
        guidedTask={{ action: "advance", complete: advance }}
      />,
    );
    const step = controls.getByRole("button", { name: "+1 draw" });
    fireEvent.change(slider, { target: { value: "5" } });
    expect(step).toBeDisabled();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(advance).not.toHaveBeenCalled();
    fireEvent.click(jumpButton);
    expect(slider).toHaveValue("4");
    fireEvent.change(slider, { target: { value: "5" } });
    expect(advance).not.toHaveBeenCalled();
    fireEvent.click(jumpButton);
    if (initialDraw === 0) fireEvent.click(step);
    else fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveValue("5");
    expect(advance).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /draw 5.*discarded.*2 zeros kept.*3 total retained/i,
      ),
      5,
    );
  },
);

describe("Selection playback", () => {
  it("steps through the first fill and negative divergence, then seeks back without revealing the outcome", async () => {
    const user = userEvent.setup();
    render(<Playback run={run} />);

    const scrubber = screen.queryByRole("slider", { name: "Candidate draw" });
    expect(scrubber).not.toBeNull();
    expect(scrubber).toHaveValue("0");
    await user.click(screen.getByRole("button", { name: "Next event" }));
    expect(scrubber).toHaveValue("2");
    expect(screen.getByRole("status")).toHaveTextContent("first quota");
    expect(screen.getByText("Kept − raw 0.00 pp")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Next event" }));
    expect(scrubber).toHaveValue("3");
    expect(screen.getByRole("status")).toHaveTextContent("high payouts");
    expect(screen.getByText("Kept − raw −33.33 pp")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next event" }));
    expect(scrubber).toHaveValue("4");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Pool filled at draw 4",
    );

    fireEvent.change(screen.getByRole("slider", { name: "Candidate draw" }), {
      target: { value: "1" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Every draw so far");
    expect(screen.queryByText(/Pool filled/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Draw 4/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Seed #100 · 0×")).toBeVisible();
    expect(screen.getByRole("button", { name: "Skip to end" })).toBeVisible();
  });

  it("reports deficits and calls the host only on explicit recovery at the budget", async () => {
    const user = userEvent.setup();
    const recoveries: PlaybackShortage[] = [];
    render(
      <Playback
        run={{ ...run, bucketIndices: [0, 1], quotas: [3, 2] }}
        onRecover={(shortage) => recoveries.push(shortage)}
      />,
    );

    expect(screen.queryByRole("button", { name: /Edit targets/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Skip to end" }),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Skip to end" }));
    expect(screen.getByRole("status")).toHaveTextContent("3 seeds missing");
    expect(screen.getByText("0× needs 2 more")).toBeVisible();
    expect(screen.getByText("2× needs 1 more")).toBeVisible();
    expect(recoveries).toEqual([]);
    await user.click(screen.getByRole("button", { name: /Edit targets/ }));
    expect(recoveries).toEqual([
      {
        missing: 3,
        deficits: [
          { bucket: 0, missing: 2 },
          { bucket: 1, missing: 1 },
        ],
      },
    ]);
  });

  it("commits exact typed draws and restores the cursor on invalid input or Escape", async () => {
    const user = userEvent.setup();
    render(<Playback run={run} />);
    expect(
      screen.queryByRole("textbox", { name: "Go to draw" }),
    ).not.toBeNull();
    const field = screen.getByRole("textbox", { name: "Go to draw" });
    const slider = screen.getByRole("slider", { name: "Candidate draw" });

    await user.type(field, "4{Enter}");
    expect(slider).toHaveValue("4");
    await user.clear(field);
    await user.type(field, "9{Enter}");
    expect(field).toHaveValue("4");
    expect(slider).toHaveValue("4");
    await user.clear(field);
    await user.type(field, "2{Escape}");
    expect(field).toHaveValue("4");
    expect(slider).toHaveValue("4");
    await user.clear(field);
    await user.type(field, "3{Tab}");
    expect(slider).toHaveValue("3");
  });

  it("starts paused with reduced motion and holds at the last fill before accelerating", async () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    try {
      render(
        <Playback
          run={{ ...run, bucketIndices: new Uint8Array(40), quotas: [1, 0] }}
        />,
      );
      const slider = screen.getByRole("slider", { name: "Candidate draw" });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(slider).toHaveValue("0");
      expect(screen.queryByRole("button", { name: "Resume" })).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Resume" }));
      await act(() => vi.advanceTimersByTimeAsync(450));
      expect(slider).toHaveValue("1");
      expect(screen.getByRole("status")).toHaveTextContent(
        "Pool filled at draw 1",
      );
      await act(() => vi.advanceTimersByTimeAsync(900));
      const trailingDraw = (slider as HTMLInputElement).valueAsNumber;
      expect(trailingDraw).toBeGreaterThan(10);
      expect(trailingDraw).toBeLessThan(40);
      fireEvent.click(screen.getByRole("button", { name: "Pause" }));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(slider).toHaveValue(String(trailingDraw));
    } finally {
      vi.useRealTimers();
    }
  });

  it("plays a success chime at automatic bucket fills only", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.clearAllMocks();
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    try {
      render(<Playback run={run} />);
      fireEvent.click(screen.getByRole("button", { name: "Pause" }));
      fireEvent.click(screen.getByRole("button", { name: "Resume" }));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(playSuccessChime).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(playSuccessChime).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not play a chime for manual event steps or seeking", async () => {
    vi.clearAllMocks();
    const user = userEvent.setup();
    render(<Playback run={run} />);
    await user.click(screen.getByRole("button", { name: "Next event" }));
    expect(playSuccessChime).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("slider", { name: "Candidate draw" }), {
      target: { value: "3" },
    });
    expect(playSuccessChime).not.toHaveBeenCalled();
  });

  it("keeps guided milestone rendering silent", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.clearAllMocks();
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
    try {
      render(<Playback run={run} initialDraw={0} guidedMilestone="fill" />);
      await act(() => vi.advanceTimersByTimeAsync(1200));
      expect(
        screen.getByRole("slider", { name: "Candidate draw" }),
      ).toHaveValue("4");
      expect(playSuccessChime).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
