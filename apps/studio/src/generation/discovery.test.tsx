import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateSuccessChime,
  playBucketChime,
} from "../playback/success-chime";
import { Discovery } from "./discovery";
import type { Frame } from "./live-run";
import type { GenerationReport } from "./report";

vi.mock("../playback/success-chime", () => ({
  activateSuccessChime: vi.fn(),
  playBucketChime: vi.fn(),
}));

const hash = "a".repeat(64);

function makeReport({
  retained,
  minimum,
  missingKeys = 0,
  shortfalls = [],
  retentionPolicy = "global-limit",
  retentionCap,
  saturated = false,
  maxRetained = 100,
}: {
  retained: number;
  minimum: number;
  missingKeys?: number;
  shortfalls?: GenerationReport["shortfalls"];
  retentionPolicy?: GenerationReport["retentionPolicy"];
  retentionCap?: number;
  saturated?: boolean;
  maxRetained?: number;
}): GenerationReport {
  return {
    snapshotHash: hash,
    runHash: hash,
    sourceJob: null,
    retentionPolicy,
    saturated,
    searched: Math.max(10, retained),
    unclassifiedAttempts: 0,
    maximumReturn: undefined,
    seedBudget: 100,
    maxRetained,
    retained,
    missingKeys,
    missingProbability: 0,
    assignedRtp: 96,
    shortfalls,
    groups: [
      {
        id: "exact:1000000",
        name: "1×",
        retained,
        minimum,
        covered: retained > 0 ? 1 : 0,
        chance: 100,
        retentionCap,
        saturatedCount: saturated ? 1 : 0,
        saturated,
        buckets: [
          {
            payout: 1_000_000n,
            probability: 100,
            retentionCap,
            saturated,
            diversity: {
              distinctSeeds: retained,
              grids: retained,
              patterns: retained,
              experiences: retained,
            },
          },
        ],
      },
    ],
  };
}

describe("Discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  it("chimes only on automatic fills and stays silent during scrubbing or Follow live", () => {
    const startFrame: Frame = {
      time: 0,
      segment: 0,
      report: makeReport({ retained: 2, minimum: 5 }),
    };
    const filledFrame: Frame = {
      time: 1000,
      segment: 0,
      report: makeReport({ retained: 5, minimum: 5 }),
    };

    const { rerender } = render(
      <Discovery frames={[startFrame]} liveRunning={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Chimes off" }));
    expect(activateSuccessChime).toHaveBeenCalledTimes(1);
    expect(playBucketChime).not.toHaveBeenCalled();

    // Live search fills the bucket while following live -> chimes once.
    rerender(
      <Discovery frames={[startFrame, filledFrame]} liveRunning={true} />,
    );
    expect(playBucketChime).toHaveBeenCalledTimes(1);

    // Scrubbing back to start and forward to filled stays silent.
    const slider = screen.getByRole("slider", { name: "Discovery position" });
    fireEvent.change(slider, { target: { value: "0" } });
    fireEvent.change(slider, { target: { value: "1000" } });
    expect(playBucketChime).toHaveBeenCalledTimes(1);

    // Scrubbing back and clicking Follow live jumps without re-chiming.
    fireEvent.change(slider, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Follow live" }));
    expect(playBucketChime).toHaveBeenCalledTimes(1);
  });

  it("chimes during automatic playback advancement", async () => {
    vi.useFakeTimers();
    try {
      const frames: Frame[] = [
        {
          time: 0,
          segment: 0,
          report: makeReport({ retained: 2, minimum: 5 }),
        },
        {
          time: 200,
          segment: 0,
          report: makeReport({ retained: 5, minimum: 5 }),
        },
      ];
      render(<Discovery frames={frames} liveRunning={false} />);

      fireEvent.click(screen.getByRole("button", { name: "Chimes off" }));
      expect(playBucketChime).not.toHaveBeenCalled();

      // Clicking Play resets to t=0 silently, then timer ticks advance into t=200 and chime once.
      fireEvent.click(screen.getByRole("button", { name: "Play recording" }));
      expect(playBucketChime).not.toHaveBeenCalled();

      await act(() => vi.advanceTimersByTimeAsync(350));
      expect(playBucketChime).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not show Quotas filled when payouts are still missing and toggles reduced motion", () => {
    const incomplete: Frame[] = [
      {
        time: 0,
        segment: 0,
        report: makeReport({ retained: 5, minimum: 5, missingKeys: 1 }),
      },
    ];
    const { container, rerender } = render(
      <Discovery frames={incomplete} liveRunning={false} />,
    );
    expect(screen.queryByText("Quotas filled")).toBeNull();
    expect(screen.getByText("Discovery replay")).toBeTruthy();

    const complete: Frame[] = [
      {
        time: 0,
        segment: 0,
        report: makeReport({ retained: 5, minimum: 5, missingKeys: 0 }),
      },
    ];
    rerender(<Discovery frames={complete} liveRunning={false} />);
    expect(screen.getByText("Quotas filled")).toBeTruthy();

    const section = container.querySelector(".generation-runbox");
    expect(section?.classList.contains("generation-reduced")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Reduced motion" }));
    expect(section?.classList.contains("generation-reduced")).toBe(true);
  });

  it("displays per-bucket retention caps and saturation status", () => {
    const frames: Frame[] = [
      {
        time: 0,
        segment: 0,
        report: makeReport({
          retained: 250,
          minimum: 500,
          retentionPolicy: "per-bucket",
          retentionCap: 250,
          saturated: true,
          maxRetained: 250,
        }),
      },
    ];
    render(<Discovery frames={frames} liveRunning={false} />);
    expect(screen.getByText("All buckets saturated")).toBeTruthy();
    expect(screen.getByText("Retained limit")).toBeTruthy();
    expect(screen.getByText("Saturated buckets")).toBeTruthy();
    expect(screen.getAllByText("Saturated").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/250 \/ 250 cap seeds/u)).toBeTruthy();
  });
});
