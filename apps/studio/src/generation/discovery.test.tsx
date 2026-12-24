import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activateSuccessChime, playBucketChime } from "./success-chime";
import {
  getPreferences,
  resetPreferences,
  updatePreferences,
} from "../preferences/store";
import { STUDIO_PREFERENCES_STORAGE_KEY } from "../preferences/types";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import { emitTourEvent } from "../stage-kit/signals";
import { GenerationSelectionProvider } from "../runs/selection";
import { BucketInspectorContent, Discovery } from "./discovery";
import type { Frame } from "./live-run";
import type { GenerationReport } from "../runs/report";

vi.mock("./success-chime", () => ({
  activateSuccessChime: vi.fn(),
  playBucketChime: vi.fn(),
}));

const hash = "a".repeat(64);

function makeGroup(
  index: number,
  {
    retained,
    minimum,
    retentionCap,
    saturated = false,
    name,
    payout,
  }: {
    retained: number;
    minimum: number;
    retentionCap?: number;
    saturated?: boolean;
    name?: string;
    payout?: bigint;
  },
): GenerationReport["groups"][number] {
  const exactPayout = payout ?? BigInt(index + 1) * 1_000_000n;
  return {
    id: exactPayout.toString(),
    rangeSlot: exactPayout === 0n ? 0 : index + 1,
    name: name ?? `${index + 1}×`,
    retained,
    minimum,
    covered: retained > 0 ? 1 : 0,
    chance: 10,
    retentionCap,
    saturatedCount: saturated ? 1 : 0,
    saturated,
    buckets: [
      {
        payout: exactPayout,
        probability: 10,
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
  };
}

function makeReport({
  retained,
  minimum,
  missingKeys = 0,
  shortfalls = [],
  retentionPolicy = "global-limit",
  retentionCap,
  saturated = false,
  maxRetained = 100,
  groups,
}: {
  retained: number;
  minimum: number;
  missingKeys?: number;
  shortfalls?: GenerationReport["shortfalls"];
  retentionPolicy?: GenerationReport["retentionPolicy"];
  retentionCap?: number;
  saturated?: boolean;
  maxRetained?: number;
  groups?: GenerationReport["groups"];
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
    groups: groups ?? [
      {
        id: "exact:1000000",
        rangeSlot: 1,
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

function InspectorHarness({
  openInspector,
  children,
}: {
  openInspector: () => void;
  children: ReactNode;
}) {
  const { store, metadataByStage, setStageHost } =
    useStageInspectorHost(openInspector);
  const title = metadataByStage.generate?.title ?? "Inspector";
  return (
    <StageInspectorHostProvider store={store}>
      <StageInspectorScopeProvider
        stageId="generate"
        active={true}
        openInspector={openInspector}
      >
        <div className="studio-preview">
          <main>{children}</main>
          <aside aria-label={title}>
            <h2>{title}</h2>
            <StageInspectorPortalHosts
              stages={["generate"]}
              activeStage="generate"
              available={true}
              setStageHost={setStageHost}
            />
          </aside>
        </div>
      </StageInspectorScopeProvider>
    </StageInspectorHostProvider>
  );
}

describe("Discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  it("keeps the active wager visible alongside live and completed searches", () => {
    const view = (running: boolean) => (
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[]}
          liveRunning={running}
          commandBar={{
            statusText: running ? "Discovering outcomes" : "Search complete",
            beaconState: running ? "live" : "done",
            cursor: { searched: running ? 256 : 512, budget: 512 },
            roundsPerSecond: 100,
            wagerBadge: "100× Buy Free Spins",
          }}
        />
      </InspectorHarness>
    );
    const { rerender } = render(view(true));
    const headline = within(
      screen.getByRole("region", { name: "Live search" }),
    );
    expect(headline.getByText("100× Buy Free Spins")).toBeVisible();
    expect(headline.getByText(/100 seeds\/s/)).toBeVisible();
    rerender(view(false));
    expect(headline.getByText("Search complete")).toBeVisible();
    expect(headline.getByText("100× Buy Free Spins")).toBeVisible();
  });

  it("shows the newest kept seeds across payouts and fills in late splits without changing the selection", () => {
    const group = makeGroup(0, { retained: 2, minimum: 1 });
    const bucket = group.buckets[0]!;
    const view = (withSplit: boolean) => {
      const report = makeReport({
        retained: 2,
        minimum: 1,
        groups: [
          {
            ...group,
            buckets: [
              {
                ...bucket,
                latestKept: [
                  { ordinal: 2, seedTag: "12345678", payout: bucket.payout },
                ],
              },
              {
                ...bucket,
                payout: 2500000n,
                latestKept: [
                  {
                    ordinal: 7,
                    seedTag: "87654321",
                    payout: 2500000n,
                    ...(withSplit
                      ? { split: { base: 2000000n, feature: 500000n } }
                      : {}),
                  },
                ],
              },
            ],
          },
        ],
      });
      return (
        <InspectorHarness openInspector={vi.fn()}>
          <Discovery
            runId={"1".repeat(32)}
            frames={[{ report, time: 0, segment: 0 }]}
          />
        </InspectorHarness>
      );
    };
    const { rerender } = render(view(false));
    expect(screen.getByText("Seeds evaluated")).toBeVisible();
    const list = screen.getByRole("group", { name: "Latest kept seeds" });
    expect(within(list).getAllByRole("button")[0]).toHaveTextContent("#00007");
    expect(within(list).queryByText(/Base/)).toBeNull();
    fireEvent.click(within(list).getByText("#00002"));
    rerender(view(true));
    expect(screen.getByText("Base 2× · Feature +0.5×")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Replay seed #00002" }),
    ).toBeVisible();
  });

  it("drops late replay errors on a bucket switch and lets a busy replay be retried", async () => {
    let resolveTrace!: (response: Response) => void;
    const trace = new Promise<Response>((resolve) => {
      resolveTrace = resolve;
    });
    const fetcher = vi.spyOn(globalThis, "fetch");
    fetcher
      .mockResolvedValueOnce(
        Response.json({ username: "test", role: "member" }),
      )
      .mockReturnValueOnce(trace)
      .mockResolvedValueOnce(
        Response.json({ username: "test", role: "member" }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const view = (index: number) => {
      const group = makeGroup(index, { retained: 1, minimum: 1 });
      const bucket = group.buckets[0]!;
      return (
        <GenerationSelectionProvider owner="test" storage="memory">
          <BucketInspectorContent
            runId={"a".repeat(32)}
            snapshot={hash}
            group={{
              ...group,
              buckets: [
                {
                  ...bucket,
                  latestKept: [
                    {
                      ordinal: index,
                      seedTag: "12345678",
                      payout: bucket.payout,
                    },
                  ],
                },
              ],
            }}
          />
        </GenerationSelectionProvider>
      );
    };
    try {
      const { rerender } = render(view(0));
      fireEvent.click(
        screen.getByRole("button", { name: "Replay seed #00000" }),
      );
      await waitFor(() =>
        expect(fetcher.mock.calls[1]?.[0]).toMatch(/trace\/0$/),
      );
      rerender(view(1));
      expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      await act(async () => {
        resolveTrace(new Response(null, { status: 429 }));
        await trace;
      });
      expect(screen.queryByRole("alert")).toBeNull();
      const replay = screen.getByRole("button", { name: "Replay seed #00001" });
      fireEvent.click(replay);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Replay queue full",
      );
      expect(replay).toBeEnabled();
    } finally {
      fetcher.mockRestore();
    }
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
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={[startFrame]} liveRunning={true} />
      </InspectorHarness>,
    );

    // Chimes default to on; toggling off and back on persists in unified preferences and unlocks audio.
    expect(
      screen.getByRole("button", { name: "Chimes on" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Chimes on" }));
    expect(localStorage.getItem("emotiona:generation-chimes")).toBeNull();
    expect(getPreferences().sound.categories.generation).toBe(false);
    expect(getPreferences().sound.enabled).toBe(true);
    expect(
      JSON.parse(
        localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "{}",
      ) as { sound?: { categories?: { generation?: boolean } } },
    ).toMatchObject({
      sound: { enabled: true, categories: { generation: false } },
    });
    fireEvent.click(screen.getByRole("button", { name: "Chimes off" }));
    expect(getPreferences().sound.categories.generation).toBe(true);
    expect(
      JSON.parse(
        localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "{}",
      ) as { sound?: { categories?: { generation?: boolean } } },
    ).toMatchObject({
      sound: { enabled: true, categories: { generation: true } },
    });
    expect(activateSuccessChime).toHaveBeenCalledTimes(1);
    expect(playBucketChime).not.toHaveBeenCalled();

    // Inline bell shows off while master sound is muted, and clicking it unmutes master + enables generation.
    act(() => {
      updatePreferences({ sound: { enabled: false, volume: 0 } });
    });
    expect(screen.getByRole("button", { name: "Chimes off" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Chimes off" }));
    expect(getPreferences().sound.enabled).toBe(true);
    expect(getPreferences().sound.volume).toBeGreaterThan(0);
    expect(getPreferences().sound.categories.generation).toBe(true);
    expect(activateSuccessChime).toHaveBeenCalledTimes(2);

    // Inline bell shows off when master is enabled at volume 0 with generation true, and one click restores 0.7 volume.
    act(() => {
      updatePreferences({
        sound: { enabled: true, volume: 0, categories: { generation: true } },
      });
    });
    expect(screen.getByRole("button", { name: "Chimes off" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Chimes off" }));
    expect(screen.getByRole("button", { name: "Chimes on" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(getPreferences().sound.enabled).toBe(true);
    expect(getPreferences().sound.volume).toBe(0.7);
    expect(getPreferences().sound.categories.generation).toBe(true);
    expect(activateSuccessChime).toHaveBeenCalledTimes(3);

    // Live search fills the bucket while following live -> chimes once.
    rerender(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={[startFrame, filledFrame]} liveRunning={true} />
      </InspectorHarness>,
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

  it("chimes during automatic playback advancement and cycles compact speed/restart controls", async () => {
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
      render(
        <InspectorHarness openInspector={vi.fn()}>
          <Discovery frames={frames} liveRunning={false} />
        </InspectorHarness>,
      );

      const speedButton = screen.getByRole("button", {
        name: "Playback speed",
      });
      expect(speedButton).toHaveTextContent("1×");
      fireEvent.click(speedButton);
      expect(speedButton).toHaveTextContent("2×");
      fireEvent.click(speedButton);
      expect(speedButton).toHaveTextContent("4×");
      fireEvent.click(speedButton);
      expect(speedButton).toHaveTextContent("Max");
      fireEvent.click(speedButton);
      expect(speedButton).toHaveTextContent("0.5×");
      fireEvent.click(speedButton);
      expect(speedButton).toHaveTextContent("1×");

      expect(
        screen.getByRole("button", { name: "Chimes on" }),
      ).toBeInTheDocument();
      expect(playBucketChime).not.toHaveBeenCalled();

      // Clicking Replay resets to t=0 silently, then timer ticks advance into t=200 and chime once.
      fireEvent.click(screen.getByRole("button", { name: "Replay" }));
      expect(activateSuccessChime).toHaveBeenCalledTimes(1);
      expect(playBucketChime).not.toHaveBeenCalled();

      await act(() => vi.advanceTimersByTimeAsync(350));
      expect(playBucketChime).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows 100% on full vessels, freezes droplets when paused, and hides them under reduced motion", () => {
    const incomplete: Frame[] = [
      {
        time: 0,
        segment: 0,
        report: makeReport({ retained: 2, minimum: 5, missingKeys: 1 }),
      },
      {
        time: 1000,
        segment: 0,
        report: makeReport({ retained: 3, minimum: 5, missingKeys: 1 }),
      },
    ];
    const { container, rerender } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={incomplete} liveRunning={true} />
      </InspectorHarness>,
    );
    // Pause mid-run by scrubbing to t=0 while liveRunning is true.
    fireEvent.change(
      screen.getByRole("slider", { name: "Discovery position" }),
      { target: { value: "0" } },
    );
    const runbox = container.querySelector(".generation-runbox");
    expect(screen.queryByText(/Quotas filled/u)).toBeNull();
    expect(screen.getAllByText(/Discovery paused/u).length).toBeGreaterThan(0);
    expect(runbox?.classList.contains("generation-paused-motion")).toBe(true);
    // Droplets stay mounted in paused mid-run state so CSS animation-play-state: paused freezes them.
    expect(container.querySelectorAll(".generation-vessel em")).toHaveLength(7);

    const complete: Frame[] = [
      {
        time: 0,
        segment: 0,
        report: makeReport({ retained: 5, minimum: 5, missingKeys: 0 }),
      },
    ];
    rerender(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={complete} liveRunning={false} />
      </InspectorHarness>,
    );
    expect(screen.getAllByText(/Quotas filled/u).length).toBeGreaterThan(0);
    expect(
      within(
        screen.getByRole("region", { name: "Recorded discovery" }),
      ).getByText("100%"),
    ).toBeTruthy();
    expect(container.querySelectorAll(".generation-vessel em")).toHaveLength(0);

    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: media === "(prefers-reduced-motion: reduce)",
      addEventListener() {},
      removeEventListener() {},
    }));
    const reducedRender = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={incomplete} liveRunning={true} />
      </InspectorHarness>,
    );
    expect(
      reducedRender.container
        .querySelector(".generation-runbox")
        ?.classList.contains("generation-reduced"),
    ).toBe(true);
    expect(
      reducedRender.container.querySelectorAll(".generation-vessel em"),
    ).toHaveLength(0);
  });

  it("replaces history card with Telemetry Bento Deck, portals Bucket inspector to the right rail, and displays saturation and clickable payout cards", () => {
    const openInspector = vi.fn();
    const onViewTarget = vi.fn();
    const onInspectPayout = vi.fn();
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
    render(
      <InspectorHarness openInspector={openInspector}>
        <Discovery
          frames={frames}
          liveRunning={false}
          weightedPayouts={new Set(["1000000"])}
          onInspectPayout={onInspectPayout}
          onViewTarget={onViewTarget}
        />
      </InspectorHarness>,
    );

    const runbox = screen.getByRole("region", { name: "Recorded discovery" });
    const matrixCard = screen.getByRole("region", {
      name: "Live seed decision matrix",
    });
    const telemetryCard = screen.getByRole("region", {
      name: "Telemetry and discovery curve",
    });
    const inspector = screen.getByRole("complementary", {
      name: "Bucket inspector",
    });

    // Bento Deck cards are siblings outside #runbox; legacy Pool summary card is removed from main column.
    expect(runbox.contains(matrixCard)).toBe(false);
    expect(runbox.contains(telemetryCard)).toBe(false);
    expect(screen.queryByRole("region", { name: "Pool summary" })).toBeNull();

    expect(within(runbox).getByText("Full")).toBeTruthy();

    // Switch discovery curve metrics via the compact pill switcher.
    const missingPill = within(telemetryCard).getByRole("button", {
      name: "Missing",
    });
    const keepPill = within(telemetryCard).getByRole("button", {
      name: "Keep %",
    });
    const retainedPill = within(telemetryCard).getByRole("button", {
      name: "Retained",
    });
    expect(retainedPill).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(missingPill);
    expect(missingPill).toHaveAttribute("aria-pressed", "true");
    expect(retainedPill).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(keepPill);
    expect(keepPill).toHaveAttribute("aria-pressed", "true");

    // Clicking a vessel calls openInspector and updates Bucket inspector with 4-bar diversity cluster in the right rail.
    fireEvent.click(within(runbox).getByRole("button", { name: /1×/u }));
    expect(openInspector).toHaveBeenCalledTimes(1);
    expect(within(inspector).getByText("Planned chance")).toBeTruthy();
    expect(within(inspector).getByText("RTP contribution")).toBeTruthy();
    expect(within(inspector).getByText("Quota / Cap")).toBeTruthy();
    expect(within(inspector).getByText("500 / 250")).toBeTruthy();
    expect(within(inspector).getByText("Seeds")).toBeTruthy();
    expect(within(inspector).getByText("Grids")).toBeTruthy();
    expect(within(inspector).getByText("Patterns")).toBeTruthy();
    expect(within(inspector).getByText("Experiences")).toBeTruthy();
    expect(within(inspector).getByText("250 / 250 cap")).toBeTruthy();
    expect(within(inspector).getByText("Weighted")).toBeTruthy();
    expect(inspector.querySelector(".generation-wpayout-bar i")).not.toBeNull();

    // Clicking the clickable .wpayout card invokes onInspectPayout.
    fireEvent.click(
      within(inspector).getByRole("button", { name: /1×.*250 \/ 250 cap/u }),
    );
    expect(onInspectPayout).toHaveBeenCalledWith("exact:1000000", 1_000_000n);

    fireEvent.click(
      within(inspector).getByRole("button", { name: "View target →" }),
    );
    expect(onViewTarget).toHaveBeenCalledTimes(1);
  });

  it("sets dynamic --vessel-cols for 4, 6, 9, and 12 payout groups", () => {
    for (const [count, expectedCols] of [
      [4, "4"],
      [6, "6"],
      [9, "6"],
      [12, "6"],
    ] as const) {
      const groups = Array.from({ length: count }, (_, index) =>
        makeGroup(index, { retained: 3, minimum: 5 }),
      );
      const { container, unmount } = render(
        <InspectorHarness openInspector={vi.fn()}>
          <Discovery
            frames={[
              {
                time: 0,
                segment: 0,
                report: makeReport({ retained: 3 * count, minimum: 5, groups }),
              },
            ]}
            liveRunning={false}
          />
        </InspectorHarness>,
      );
      const buckets = container.querySelector<HTMLElement>(
        ".generation-buckets",
      );
      expect(buckets?.style.getPropertyValue("--vessel-cols")).toBe(
        expectedCols,
      );
      expect(buckets?.querySelectorAll("button")).toHaveLength(count);
      unmount();
    }
  });

  it("renders dashed minimum and cap vessels, milestone diamonds, and idle pre-flight vessels", () => {
    const idleRender = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[]}
          placeholderGroups={[
            makeGroup(0, {
              retained: 0,
              minimum: 120,
              retentionCap: 480,
              name: "No win",
              payout: 0n,
            }),
          ]}
          placeholderMaxRetained={2048}
        />
      </InspectorHarness>,
    );
    expect(
      idleRender.container.querySelector(".generation-idle-stage"),
    ).not.toBeNull();
    expect(
      idleRender.container.querySelector(".generation-quota-line"),
    ).not.toBeNull();
    expect(
      idleRender.container.querySelectorAll(".generation-vessel em"),
    ).toHaveLength(0);
    expect(
      idleRender.container.querySelector(".generation-cap-desktop")
        ?.textContent,
    ).toBe("0 / 480");
    idleRender.unmount();

    const withOutcomes: GenerationReport = {
      ...makeReport({
        retained: 2,
        minimum: 1,
        retentionPolicy: "per-bucket",
        retentionCap: 2,
        saturated: true,
        maxRetained: 2,
      }),
      searched: 4,
      groups: [
        {
          id: "0",
          rangeSlot: 0,
          name: "No win",
          minimum: 1,
          retained: 2,
          covered: 1,
          chance: 100,
          retentionCap: 2,
          saturatedCount: 1,
          saturated: true,
          retainedOutcomes: [
            { ordinal: 0, seedTag: "00000001" },
            { ordinal: 2, seedTag: "00000003" },
          ],
          buckets: [
            {
              payout: 0n,
              probability: 100,
              retentionCap: 2,
              saturated: true,
              diversity: {
                distinctSeeds: 2,
                grids: 2,
                patterns: 1,
                experiences: 2,
              },
              outcomes: [
                { ordinal: 0, seedTag: "00000001" },
                { ordinal: 2, seedTag: "00000003" },
              ],
            },
          ],
        },
      ],
    };
    const { container } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[{ time: 0, segment: 0, report: withOutcomes }]}
          liveRunning={false}
        />
      </InspectorHarness>,
    );
    expect(container.querySelector(".generation-quota-line")).not.toBeNull();
    expect(container.querySelector(".generation-sat-fill")).not.toBeNull();
    expect(container.querySelectorAll(".generation-m-tick")).toHaveLength(1);
    expect(
      container.querySelector(".generation-cap-desktop")?.textContent,
    ).toBe("2 / 2");
  });

  it("formats idle KPI percentages and payout targets with display preferences", () => {
    window.localStorage.clear();
    resetPreferences();
    try {
      render(
        <InspectorHarness openInspector={vi.fn()}>
          <Discovery
            frames={[]}
            placeholderGroups={[
              makeGroup(0, {
                retained: 0,
                minimum: 40,
                retentionCap: 160,
                name: "5×",
                payout: 5_000_000n,
              }),
            ]}
            placeholderMaxRetained={640}
          />
        </InspectorHarness>,
      );
      const telemetry = screen.getByRole("region", {
        name: "Telemetry and discovery curve",
      });
      const kpi = (label: string) =>
        within(telemetry).getByText(label).nextElementSibling?.textContent;
      expect(kpi("Max target")).toBe("5×");
      expect(kpi("Target RTP")).toMatch(/^\d+\.\d%$/u);
      act(() => {
        updatePreferences({
          display: { unitMode: "currency", currency: "USD", precision: "high" },
        });
      });
      expect(kpi("Max target")).toBe("$5.0000");
      expect(kpi("Target RTP")).toMatch(/^\d+\.\d{4}%$/u);
      expect(kpi("Hit rate")).toMatch(/^\d+\.\d{4}%$/u);
    } finally {
      window.localStorage.clear();
      resetPreferences();
    }
  });

  it("renders 48-cell Seed Decision Matrix with roving tabindex, arrow navigation, idle planned mix, and legacy fallback", () => {
    const idleView = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[]}
          placeholderGroups={[
            makeGroup(0, {
              retained: 0,
              minimum: 120,
              retentionCap: 480,
              name: "No win",
              payout: 0n,
            }),
            makeGroup(1, {
              retained: 0,
              minimum: 40,
              retentionCap: 160,
              name: "5×",
              payout: 5_000_000n,
            }),
          ]}
          placeholderMaxRetained={640}
        />
      </InspectorHarness>,
    );
    const idleMatrix = screen.getByRole("region", {
      name: "Live seed decision matrix",
    });
    expect(idleMatrix.querySelectorAll(".generation-s-cell")).toHaveLength(48);
    expect(within(idleMatrix).getByText("Standby")).toBeTruthy();
    const idleTelemetry = screen.getByRole("region", {
      name: "Telemetry and discovery curve",
    });
    expect(within(idleTelemetry).getByText("Planned payout mix")).toBeTruthy();
    expect(within(idleTelemetry).getByText("Target RTP")).toBeTruthy();
    expect(within(idleTelemetry).getByText("Hit rate")).toBeTruthy();
    expect(within(idleTelemetry).getByText("Min floor")).toBeTruthy();
    expect(within(idleTelemetry).getByText("Max target")).toBeTruthy();
    idleView.unmount();

    const recentSeeds = Array.from({ length: 48 }, (_, index) => ({
      ordinal: index,
      payout: index % 3 === 0 ? 5_000_000n : 0n,
      kept: index % 3 === 0,
      reason:
        index % 3 === 0
          ? ("kept" as const)
          : index % 3 === 1
            ? ("saturated" as const)
            : ("unweighted" as const),
    }));
    const outcomes = recentSeeds
      .filter((item) => item.kept)
      .map((item) => ({
        ordinal: item.ordinal,
        seedTag: item.ordinal.toString(16).padStart(8, "0"),
      }));
    const activeReport: GenerationReport = {
      ...makeReport({
        retained: outcomes.length,
        minimum: 8,
        retentionPolicy: "per-bucket",
        retentionCap: outcomes.length,
        saturated: true,
        maxRetained: 48,
      }),
      searched: 48,
      recentSeeds,
      groups: [
        {
          id: "0",
          rangeSlot: 1,
          name: "5×",
          minimum: 8,
          retained: outcomes.length,
          covered: 1,
          chance: 100,
          retentionCap: outcomes.length,
          saturatedCount: 1,
          saturated: true,
          retainedOutcomes: outcomes,
          buckets: [
            {
              payout: 5_000_000n,
              probability: 100,
              retentionCap: outcomes.length,
              saturated: true,
              diversity: {
                distinctSeeds: outcomes.length,
                grids: outcomes.length,
                patterns: 3,
                experiences: outcomes.length,
              },
              outcomes,
            },
          ],
        },
      ],
    };

    const activeView = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[{ time: 0, segment: 0, report: activeReport }]}
          liveRunning={false}
          commandBar={{
            statusText: "Search complete",
            beaconState: "done",
            cursor: { searched: 48, budget: 48 },
            roundsPerSecond: 148_200,
          }}
        />
      </InspectorHarness>,
    );
    const matrix = screen.getByRole("region", {
      name: "Live seed decision matrix",
    });
    const cells =
      matrix.querySelectorAll<HTMLButtonElement>(".generation-s-cell");
    expect(cells).toHaveLength(48);
    expect(cells[0]?.classList.contains("is-newest")).toBe(true);
    expect(cells[0]?.tabIndex).toBe(0);
    expect(cells[1]?.tabIndex).toBe(-1);
    expect(matrix.querySelectorAll(".generation-s-cell.is-kept")).toHaveLength(
      outcomes.length,
    );
    expect(matrix.querySelector(".generation-seed-ticker")).toBeNull();
    cells[0]?.focus();
    fireEvent.keyDown(cells[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(cells[1]);
    expect(cells[1]?.tabIndex).toBe(0);
    expect(cells[0]?.tabIndex).toBe(-1);
    fireEvent.click(cells[2]!);
    expect(cells[2]?.classList.contains("is-sel")).toBe(true);
    expect(matrix.querySelector('[aria-live="polite"]')?.textContent).toContain(
      "Draw #46",
    );
    expect(within(matrix).getByText("kept")).toBeTruthy();
    expect(within(matrix).getByText("saturated")).toBeTruthy();
    expect(within(matrix).getByText("outside quota")).toBeTruthy();
    const telemetry = screen.getByRole("region", {
      name: "Telemetry and discovery curve",
    });
    expect(within(telemetry).getByText("148.2k/s")).toBeTruthy();
    expect(within(telemetry).getByText("5×")).toBeTruthy();
    expect(
      telemetry.querySelectorAll(".generation-curve-svg line").length,
    ).toBeGreaterThan(0);
    activeView.unmount();

    const { recentSeeds: _omitted, ...legacyReport } = activeReport;
    void _omitted;
    const legacyView = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[{ time: 0, segment: 0, report: legacyReport }]}
          liveRunning={false}
        />
      </InspectorHarness>,
    );
    const legacyMatrix = screen.getByRole("region", {
      name: "Live seed decision matrix",
    });
    fireEvent.click(legacyMatrix.querySelector("button")!);
    expect(
      legacyMatrix.querySelector(".generation-seed-ticker")?.textContent,
    ).toContain("Discarded · reason unavailable");
    legacyView.unmount();
  });

  it("plays a softer chime on quota met and a full chime on saturation during timeline playback", () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    let fakeNow = 0;
    const perfSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNow);
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        const id = nextId++;
        callbacks.set(id, cb);
        return id;
      });
    const cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        callbacks.delete(id);
      });

    try {
      const outcomes = Array.from({ length: 6 }, (_, i) => ({
        ordinal: (i + 1) * 10,
        seedTag: `seed-${i + 1}`,
      }));
      const report: GenerationReport = {
        ...makeReport({
          retained: 6,
          minimum: 2,
          retentionPolicy: "per-bucket",
          retentionCap: 6,
          saturated: true,
        }),
        searched: 100,
        retained: 6,
        maxRetained: 6,
        groups: [
          {
            ...makeReport({
              retained: 6,
              minimum: 2,
              retentionPolicy: "per-bucket",
              retentionCap: 6,
              saturated: true,
            }).groups[0]!,
            retainedOutcomes: outcomes,
            buckets: [
              {
                payout: 5n,
                probability: 0.25,
                retentionCap: 6,
                saturated: true,
                outcomes,
                diversity: {
                  distinctSeeds: 6,
                  grids: 6,
                  patterns: 1,
                  experiences: 6,
                },
              },
            ],
          },
        ],
      };

      render(
        <InspectorHarness openInspector={vi.fn()}>
          <Discovery
            frames={[{ time: 0, segment: 0, report }]}
            liveRunning={false}
          />
        </InspectorHarness>,
      );

      // Speed up to 4× (3600ms total) and start replay from draw 0
      const speedButton = screen.getByRole("button", {
        name: "Playback speed",
      });
      fireEvent.click(speedButton); // 2×
      fireEvent.click(speedButton); // 4×
      fireEvent.click(screen.getByRole("button", { name: "Replay" }));

      // Advance RAF frames through quota (draw 21) and saturation (draw 61)
      for (let step = 0; step < 80; step += 1) {
        fakeNow += 60;
        const pending = [...callbacks.values()];
        callbacks.clear();
        act(() => {
          pending.forEach((cb) => cb(fakeNow));
        });
      }

      // Quota met plays the softer chime; saturation plays the full chime
      expect(playBucketChime).toHaveBeenCalledWith(523, 0, {
        gain: 0.042,
        duration: 0.26,
      });
      expect(playBucketChime).toHaveBeenCalledWith(523, 0);
    } finally {
      perfSpy.mockRestore();
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it("buffers generate:replay emitted before the outcome timeline arrives and replays from draw 0", () => {
    const progressReport = makeReport({
      retained: 3,
      minimum: 2,
      retentionPolicy: "per-bucket",
      retentionCap: 6,
      saturated: false,
    });
    const outcomes = Array.from({ length: 6 }, (_, i) => ({
      ordinal: (i + 1) * 10,
      seedTag: `seed-${i + 1}`,
    }));
    const finalReport: GenerationReport = {
      ...makeReport({
        retained: 6,
        minimum: 2,
        retentionPolicy: "per-bucket",
        retentionCap: 6,
        saturated: true,
      }),
      searched: 100,
      retained: 6,
      maxRetained: 6,
      groups: [
        {
          ...makeReport({
            retained: 6,
            minimum: 2,
            retentionPolicy: "per-bucket",
            retentionCap: 6,
            saturated: true,
          }).groups[0]!,
          retainedOutcomes: outcomes,
          buckets: [
            {
              payout: 5n,
              probability: 0.25,
              retentionCap: 6,
              saturated: true,
              outcomes,
              diversity: {
                distinctSeeds: 6,
                grids: 6,
                patterns: 1,
                experiences: 6,
              },
            },
          ],
        },
      ],
    };

    const { rerender } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[{ time: 0, segment: 0, report: progressReport }]}
          liveRunning={true}
        />
      </InspectorHarness>,
    );

    // Emit tour replay while Discovery only has a progress frame (no timeline yet).
    act(() => {
      emitTourEvent({ type: "generate:replay" });
    });

    // Once the final result frame arrives with retainedOutcomes, replay starts from draw 0.
    rerender(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[
            { time: 0, segment: 0, report: progressReport },
            { time: 2000, segment: 0, report: finalReport },
          ]}
          liveRunning={false}
        />
      </InspectorHarness>,
    );

    const bucket = within(screen.getByLabelText("Payout buckets")).getByRole(
      "button",
    );
    expect(within(bucket).getByText("0%")).toBeInTheDocument();
  });

  it("renders placeholder vessels with live-cursor progress while waiting for the first frame and enables smooth live streaming once frames arrive", () => {
    const placeholder = makeReport({
      retained: 0,
      minimum: 10,
      retentionPolicy: "per-bucket",
      retentionCap: 20,
    }).groups;

    const { rerender, container } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[]}
          placeholderGroups={placeholder}
          placeholderMaxRetained={2048}
          liveRunning={true}
          commandBar={{
            statusText: "Discovering outcomes",
            beaconState: "live",
            cursor: { searched: 4096, budget: 10_000 },
          }}
        />
      </InspectorHarness>,
    );

    expect(
      screen.getByRole("region", { name: "Recorded discovery" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for first live progress batch…"),
    ).toBeInTheDocument();
    expect(screen.getByText("Starting discovery")).toBeInTheDocument();
    const progressFill = container.querySelector<HTMLElement>(
      "[role=progressbar] > i",
    );
    expect(progressFill?.style.width).toBe("40.96%");

    const liveFrameReport: GenerationReport = {
      ...makeReport({
        retained: 5,
        minimum: 10,
        retentionPolicy: "per-bucket",
        retentionCap: 20,
      }),
      searched: 4096,
      seedBudget: 10_000,
    };
    rerender(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[{ time: 500, segment: 0, report: liveFrameReport }]}
          placeholderGroups={placeholder}
          placeholderMaxRetained={2048}
          liveRunning={true}
          commandBar={{
            statusText: "Discovering outcomes",
            beaconState: "live",
            cursor: { searched: 4096, budget: 10_000 },
          }}
        />
      </InspectorHarness>,
    );

    expect(
      screen.getByRole("region", { name: "Recorded discovery" }),
    ).toHaveClass("generation-live-streaming");
  });
});

describe("Bucket status wording", () => {
  const groups = [
    makeGroup(0, { retained: 0, minimum: 0 }),
    makeGroup(1, { retained: 3, minimum: 0 }),
  ];

  it("judges a minimum-zero bucket the same way in vessels, phone rows and the inspector", () => {
    const { container } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery
          frames={[
            {
              time: 0,
              segment: 0,
              report: makeReport({ retained: 3, minimum: 0, groups }),
            },
          ]}
        />
      </InspectorHarness>,
    );
    const chips = [
      ...container.querySelectorAll(".generation-buckets button > .ui-chip"),
    ].map((chip) => chip.textContent);
    expect(chips).toEqual(["Below minimum", "Full"]);
    const rows = [
      ...container.querySelectorAll(".generation-phone-rows small"),
    ].map((row) => row.textContent);
    expect(rows).toEqual(["Below minimum · minimum 0", "Full · minimum 0"]);
    const inspector = screen.getByRole("complementary");
    expect(within(inspector).getByText("Below minimum")).toBeTruthy();
  });

  it("reads idle buckets as Ready to screen readers too", () => {
    const { container } = render(
      <InspectorHarness openInspector={vi.fn()}>
        <Discovery frames={[]} placeholderGroups={groups} />
      </InspectorHarness>,
    );
    const spoken = [
      ...container.querySelectorAll(
        ".generation-buckets button > .studio-preview-sr-only",
      ),
    ].map((text) => text.textContent);
    expect(spoken).toHaveLength(2);
    for (const text of spoken) expect(text).toMatch(/· Ready$/u);
  });
});
