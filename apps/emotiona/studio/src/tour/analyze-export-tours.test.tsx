import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeView } from "../model/analyze-view";
import { exportView } from "../model/export-view";
import * as generationClient from "../runs/client";
import type { GenerationReport } from "../runs/report";
import * as generationSelection from "../runs/selection";
import { createStudioDraft, signal } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import {
  orchardFreeSpins,
  orchardFreeSpinsTourSeedPrefix,
} from "../model/orchard-free-spins";
import type { Stage } from "../model/registry";
import {
  analyzeBreakdownsSteps,
  analyzeExperimentsSteps,
  analyzeResultsSteps,
} from "./analyze-tours";
import { compileTour } from "./catalog";
import { TourController } from "./controller";
import {
  activeTourEphemeralJobCount,
  cancelAllTourEphemeralJobs,
} from "../runs/ephemeral-jobs";
import {
  exportPackageSteps,
  exportReadinessSteps,
  exportReplaySteps,
} from "./export-tours";
import {
  clearTourSandboxRunCache,
  ensureTourSandboxRun,
  type TourSandboxGenerationSelection,
} from "./sandbox-run";
import { quickTourEntries } from "./quick-tour";
import { emitTourEvent, type TourStepContext } from "../stage-kit/signals";

function createOrchardDraft() {
  return createStudioDraft(
    decodeLinesDraft(orchardFreeSpins),
    decodeLinesDraft,
    "base",
  );
}

function createStepContext(
  draft: ReturnType<typeof createOrchardDraft>,
  stageValue: Stage,
): TourStepContext {
  const stageSignal = signal<Stage | undefined>(stageValue);
  return {
    draft,
    stage: () => stageSignal.get(),
    stageSignal,
    setStage: (next) => stageSignal.set(next),
    inspect: (selected) => draft.select(selected),
    sandboxRoot: () => document.body,
    sheetDock: () => null,
    closeSheet: () => Promise.resolve(),
    resolveTarget: (selector) =>
      selector === "body"
        ? document.body
        : document.body.querySelector<HTMLElement>(selector),
  };
}

const fakeReport = {
  searched: 512,
  retained: 512,
  maxRetained: 512,
  retentionPolicy: "per-bucket",
  missingKeys: 0,
  shortfalls: [],
  groups: [],
} as unknown as GenerationReport;

function makeJob(
  id: string,
  state: generationClient.GenerationJob["state"],
  expiresAt: number | null,
): generationClient.GenerationJob {
  return {
    id,
    state,
    cursor: expiresAt === null ? 128 : 512,
    seedCount: 512,
    inputDigest: "a".repeat(64),
    snapshotHash: "b".repeat(64),
    expiresAt,
    failure: null,
  };
}

afterEach(async () => {
  clearTourSandboxRunCache();
  await cancelAllTourEphemeralJobs();
  vi.restoreAllMocks();
});

describe("ensureTourSandboxRun bootstrap, caching, 404 expiry fallback, and abort cleanup", () => {
  it("submits a fresh deterministic 512/512 ephemeral job, caches it, and reuses on subsequent calls", async () => {
    const jobId = "11111111111111111111111111111111";
    const inputDigest = "a".repeat(64);
    const resultDigest = "c".repeat(64);

    vi.spyOn(generationClient, "newGenerationId").mockReturnValue(jobId);
    const submitSpy = vi
      .spyOn(generationClient, "submitGeneration")
      .mockResolvedValue(makeJob(jobId, "running", null));
    const readJobSpy = vi
      .spyOn(generationClient, "readGenerationJob")
      .mockResolvedValue(makeJob(jobId, "succeeded", 1_900_000_000));
    vi.spyOn(generationClient, "readGenerationInput").mockResolvedValue({
      data: {},
      digest: inputDigest,
    });
    vi.spyOn(generationClient, "readGenerationResult").mockResolvedValue({
      data: {},
      digest: resultDigest,
    });
    const verifySpy = vi
      .spyOn(generationSelection, "verifyGenerationSelection")
      .mockResolvedValue(fakeReport);

    const select = vi.fn();
    const sel: TourSandboxGenerationSelection = {
      owner: "test",
      current: null,
      report: null,
      select,
    };

    const first = await ensureTourSandboxRun(
      "test",
      sel,
      new AbortController().signal,
    );
    expect(first.run).toEqual({ id: jobId, inputDigest, resultDigest });
    expect(first.report).toBe(fakeReport);
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy.mock.calls[0]?.[0]).toMatchObject({
      owner: "test",
      id: jobId,
      ephemeral: true,
      settings: {
        seedPrefix: [...orchardFreeSpinsTourSeedPrefix],
        seedBudget: 512,
        maxRetained: 512,
        retentionPolicy: "per-bucket",
      },
    });
    expect(readJobSpy).toHaveBeenCalledWith(jobId, expect.any(AbortSignal));
    expect(select).toHaveBeenCalledWith(first.run, fakeReport);
    expect(activeTourEphemeralJobCount()).toBe(0);

    // Second call with empty selection reuses the in-memory cached run after verifying it is live.
    const select2 = vi.fn();
    const second = await ensureTourSandboxRun(
      "test",
      { owner: "test", current: null, report: null, select: select2 },
      new AbortController().signal,
    );
    expect(second.run).toEqual(first.run);
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(verifySpy).toHaveBeenCalledTimes(2);
    expect(select2).toHaveBeenCalledWith(first.run, fakeReport);
  });

  it("recovers from 404 expiry on a cached or active run by submitting a fresh ephemeral run", async () => {
    const expiredRun: generationSelection.SavedGenerationRun = {
      id: "22222222222222222222222222222222",
      inputDigest: "1".repeat(64),
      resultDigest: "2".repeat(64),
    };
    const freshId = "33333333333333333333333333333333";
    const freshInputDigest = "d".repeat(64);
    const freshResultDigest = "e".repeat(64);

    vi.spyOn(generationClient, "newGenerationId").mockReturnValue(freshId);
    const submitSpy = vi
      .spyOn(generationClient, "submitGeneration")
      .mockResolvedValue(makeJob(freshId, "succeeded", 1_900_000_000));
    vi.spyOn(generationClient, "readGenerationInput").mockResolvedValue({
      data: {},
      digest: freshInputDigest,
    });
    vi.spyOn(generationClient, "readGenerationResult").mockResolvedValue({
      data: {},
      digest: freshResultDigest,
    });
    vi.spyOn(
      generationSelection,
      "verifyGenerationSelection",
    ).mockImplementation((run) => {
      if (run.id === expiredRun.id) {
        return Promise.reject(
          new generationClient.GenerationRequestError(
            404,
            "Generation job not found.",
          ),
        );
      }
      return Promise.resolve(fakeReport);
    });

    const select = vi.fn();
    const recovered = await ensureTourSandboxRun(
      "test",
      {
        owner: "test",
        current: expiredRun,
        report: fakeReport,
        select,
      },
      new AbortController().signal,
    );

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(recovered.run).toEqual({
      id: freshId,
      inputDigest: freshInputDigest,
      resultDigest: freshResultDigest,
    });
    expect(select).toHaveBeenCalledWith(recovered.run, fakeReport);
    expect(activeTourEphemeralJobCount()).toBe(0);
  });

  describe("handoff from the cold-open run to a newer Generate run", () => {
    const coldId = "66666666666666666666666666666666";
    const generatedRun: generationSelection.SavedGenerationRun = {
      id: "77777777777777777777777777777777",
      inputDigest: "7".repeat(64),
      resultDigest: "8".repeat(64),
    };
    const generatedReport = {
      ...fakeReport,
      searched: 10_000,
    };

    function createSelection() {
      const state: {
        current: generationSelection.SavedGenerationRun | null;
        report: GenerationReport | null;
        saved: readonly generationSelection.SavedGenerationRun[];
      } = { current: null, report: null, saved: [] };
      const sel: TourSandboxGenerationSelection = {
        owner: "test",
        get current() {
          return state.current;
        },
        get report() {
          return state.report;
        },
        get saved() {
          return state.saved;
        },
        select: (run, report) => {
          state.current = run;
          state.report = report ?? null;
          if (run) {
            state.saved = [
              run,
              ...state.saved.filter(({ id }) => id !== run.id),
            ];
          }
        },
      };
      return {
        sel,
        remember: (run: generationSelection.SavedGenerationRun) => {
          state.saved = [run, ...state.saved];
        },
      };
    }

    function mockGeneration(expired: ReadonlySet<string>) {
      vi.spyOn(generationClient, "newGenerationId").mockReturnValue(coldId);
      const submitSpy = vi
        .spyOn(generationClient, "submitGeneration")
        .mockResolvedValue(makeJob(coldId, "succeeded", 1_900_000_000));
      vi.spyOn(generationClient, "readGenerationInput").mockResolvedValue({
        data: {},
        digest: "a".repeat(64),
      });
      vi.spyOn(generationClient, "readGenerationResult").mockResolvedValue({
        data: {},
        digest: "b".repeat(64),
      });
      vi.spyOn(
        generationSelection,
        "verifyGenerationSelection",
      ).mockImplementation((run) =>
        expired.has(run.id)
          ? Promise.reject(
              new generationClient.GenerationRequestError(404, "Expired."),
            )
          : Promise.resolve(
              run.id === generatedRun.id ? generatedReport : fakeReport,
            ),
      );
      return submitSpy;
    }

    it("promotes the newer saved run over the run it selected itself", async () => {
      const submitSpy = mockGeneration(new Set());
      const { sel, remember } = createSelection();
      const { signal: live } = new AbortController();

      const cold = await ensureTourSandboxRun("test", sel, live);
      expect(cold.run.id).toBe(coldId);

      remember(generatedRun);
      const promoted = await ensureTourSandboxRun("test", sel, live);
      expect(promoted.run).toEqual(generatedRun);
      expect(promoted.report.searched).toBe(10_000);
      expect(sel.current).toEqual(generatedRun);

      // Later steps keep the promoted run without another search.
      const again = await ensureTourSandboxRun("test", sel, live);
      expect(again.run).toEqual(generatedRun);
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    it("falls back to the live cold-open run when the newer saved run expired", async () => {
      const submitSpy = mockGeneration(new Set([generatedRun.id]));
      const { sel, remember } = createSelection();
      const { signal: live } = new AbortController();

      await ensureTourSandboxRun("test", sel, live);
      remember(generatedRun);
      const kept = await ensureTourSandboxRun("test", sel, live);
      expect(kept.run.id).toBe(coldId);
      expect(sel.current?.id).toBe(coldId);
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    it("keeps a run the visitor selected even when a newer one is saved", async () => {
      mockGeneration(new Set());
      const { sel, remember } = createSelection();
      const picked: generationSelection.SavedGenerationRun = {
        id: "99999999999999999999999999999999",
        inputDigest: "9".repeat(64),
        resultDigest: "9".repeat(64),
      };
      sel.select(picked, fakeReport);
      remember(generatedRun);

      const kept = await ensureTourSandboxRun(
        "test",
        sel,
        new AbortController().signal,
      );
      expect(kept.run).toEqual(picked);
      expect(sel.current).toEqual(picked);
    });
  });

  it("cancels an in-flight ephemeral job and cleans up the registry when aborted", async () => {
    const jobId = "44444444444444444444444444444444";
    vi.spyOn(generationClient, "newGenerationId").mockReturnValue(jobId);
    vi.spyOn(generationClient, "submitGeneration").mockResolvedValue(
      makeJob(jobId, "running", null),
    );
    const cancelSpy = vi
      .spyOn(generationClient, "changeGenerationJob")
      .mockResolvedValue(makeJob(jobId, "cancelled", 1_900_000_000));

    const controller = new AbortController();
    const pending = ensureTourSandboxRun(
      "test",
      { owner: "test", current: null, report: null, select: vi.fn() },
      controller.signal,
    );

    // Wait a tick for submitGeneration to resolve and polling wait to begin.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(activeTourEphemeralJobCount()).toBe(1);

    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledWith(
      jobId,
      "cancel",
      "test",
      expect.any(AbortSignal),
    );
    expect(activeTourEphemeralJobCount()).toBe(0);
  });
});

describe("Analyze nested leaf tours (entry, predicates, performSkip)", () => {
  it("verifies Analyze › Results steps and skip fallbacks", async () => {
    const draft = createOrchardDraft();
    const ctx = createStepContext(draft, "analyze");

    expect(analyzeResultsSteps.map((s) => s.id)).toEqual([
      "analyze-results-overview",
      "analyze-results-distribution",
      "analyze-results-metric",
      "analyze-results-sessions",
      "analyze-results-session-scrub",
    ]);
    expect(
      analyzeResultsSteps.every((s) => s.entry?.requiresRun === true),
    ).toBe(true);

    // Step 2: Distribution nav click
    const distStep = analyzeResultsSteps[1]!;
    analyzeView(draft).set("Overview");
    const distBaseline = distStep.captureBaseline?.(ctx);
    expect(distStep.isSatisfied?.(ctx, distBaseline, null)).toBe(false);
    await distStep.performSkip?.(ctx);
    expect(analyzeView(draft).get()).toBe("Distribution");
    expect(distStep.isSatisfied?.(ctx, distBaseline, null)).toBe(true);

    // Step 3: Metric switch
    const metricStep = analyzeResultsSteps[2]!;
    expect(metricStep.isSatisfied?.(ctx, null, null)).toBe(false);
    const receivedMetric: string[] = [];
    const unsubMetric = metricStep.subscribe?.(ctx, (e) => {
      if (e) receivedMetric.push(e.type);
    });
    await metricStep.performSkip?.(ctx);
    expect(receivedMetric).toEqual(["analyze:metric"]);
    expect(
      metricStep.isSatisfied?.(ctx, null, { type: "analyze:metric" }),
    ).toBe(true);
    unsubMetric?.();

    // Step 4: Sessions nav click
    const sessionsNavStep = analyzeResultsSteps[3]!;
    const sessionsBaseline = sessionsNavStep.captureBaseline?.(ctx);
    await sessionsNavStep.performSkip?.(ctx);
    expect(analyzeView(draft).get()).toBe("Sessions");
    expect(sessionsNavStep.isSatisfied?.(ctx, sessionsBaseline, null)).toBe(
      true,
    );

    // Step 5: Sessions scrub
    const scrubStep = analyzeResultsSteps[4]!;
    const receivedScrub: string[] = [];
    const unsubScrub = scrubStep.subscribe?.(ctx, (e) => {
      if (e) receivedScrub.push(e.type);
    });
    await scrubStep.performSkip?.(ctx);
    expect(receivedScrub).toEqual(["analyze:session-scrub"]);
    expect(
      scrubStep.isSatisfied?.(ctx, null, { type: "analyze:session-scrub" }),
    ).toBe(true);
    unsubScrub?.();
  });

  it("verifies Analyze › Breakdowns and Analyze › Experiments steps and skip fallbacks", async () => {
    const draft = createOrchardDraft();
    const ctx = createStepContext(draft, "analyze");

    expect(analyzeBreakdownsSteps[0]?.entry).toEqual({
      stage: "analyze",
      analyzeView: "Symbols & Lines",
      requiresRun: true,
    });
    const featuresNav = analyzeBreakdownsSteps[1]!;
    analyzeView(draft).set("Symbols & Lines");
    const featuresBaseline = featuresNav.captureBaseline?.(ctx);
    expect(featuresNav.isSatisfied?.(ctx, featuresBaseline, null)).toBe(false);
    await featuresNav.performSkip?.(ctx);
    expect(analyzeView(draft).get()).toBe("Features");
    expect(featuresNav.isSatisfied?.(ctx, featuresBaseline, null)).toBe(true);

    expect(analyzeExperimentsSteps[0]?.entry).toEqual({
      stage: "analyze",
      analyzeView: "Convergence",
      requiresRun: true,
    });
    const sweepNav = analyzeExperimentsSteps[1]!;
    analyzeView(draft).set("Convergence");
    const sweepBaseline = sweepNav.captureBaseline?.(ctx);
    expect(sweepNav.isSatisfied?.(ctx, sweepBaseline, null)).toBe(false);
    await sweepNav.performSkip?.(ctx);
    expect(analyzeView(draft).get()).toBe("Parameter Sweep");
    expect(sweepNav.isSatisfied?.(ctx, sweepBaseline, null)).toBe(true);
  });
});

describe("Live Tour sample steps", () => {
  it.each([
    [
      "quick-analyze-sessions",
      "analyze-sessions-run",
      "analyze-sessions-controls",
    ],
    [
      "quick-analyze-convergence",
      "analyze-convergence-run",
      "analyze-convergence",
    ],
  ])(
    "%s runs its sample again when the first request was cancelled",
    async (id, runTarget, resultTarget) => {
      const step = quickTourEntries.find((entry) => entry.step.id === id)?.step;
      const { button, root } = (() => {
        const root = document.createElement("div");
        const button = document.createElement("button");
        button.dataset.tour = runTarget;
        root.append(button);
        document.body.append(root);
        return { button, root };
      })();
      let runs = 0;
      button.addEventListener("click", () => {
        runs += 1;
        button.disabled = true;
        const attempt = runs;
        setTimeout(() => {
          button.disabled = false;
          if (attempt === 1) return;
          const result = document.createElement("div");
          result.dataset.tour = resultTarget;
          root.append(result);
        }, 30);
      });
      try {
        const ctx = createStepContext(createOrchardDraft(), "analyze");
        await step?.before?.(ctx, new AbortController().signal);
        expect(runs).toBe(2);
        expect(ctx.resolveTarget(`[data-tour="${resultTarget}"]`)).not.toBe(
          null,
        );

        // Coming Back to a finished sample keeps it.
        await step?.before?.(ctx, new AbortController().signal);
        expect(runs).toBe(2);
      } finally {
        root.remove();
      }
    },
    4_000,
  );
});

describe("Export nested leaf tours (entry, predicates, performSkip)", () => {
  it("verifies Readiness, Package, and Round replay steps and skip fallbacks", async () => {
    const draft = createOrchardDraft();
    const ctx = createStepContext(draft, "export");

    expect(exportReadinessSteps.map((s) => s.id)).toEqual([
      "export-readiness-intro",
      "export-readiness-check",
    ]);
    expect(exportPackageSteps.map((s) => s.id)).toEqual([
      "export-package-card",
    ]);
    expect(exportReplaySteps.map((s) => s.id)).toEqual(["export-replay-step"]);

    // Readiness check expand
    const checkStep = exportReadinessSteps[1]!;
    const receivedCheck: string[] = [];
    const unsubCheck = checkStep.subscribe?.(ctx, (e) => {
      if (e) receivedCheck.push(e.type);
    });
    await checkStep.performSkip?.(ctx);
    expect(receivedCheck).toEqual(["export:check-expand"]);
    expect(
      checkStep.isSatisfied?.(ctx, null, { type: "export:check-expand" }),
    ).toBe(true);
    unsubCheck?.();

    // Package file card select
    const packageStep = exportPackageSteps[0]!;
    const receivedPkg: string[] = [];
    const unsubPkg = packageStep.subscribe?.(ctx, (e) => {
      if (e) receivedPkg.push(e.type);
    });
    await packageStep.performSkip?.(ctx);
    expect(receivedPkg).toEqual(["export:package-card"]);
    expect(
      packageStep.isSatisfied?.(ctx, null, { type: "export:package-card" }),
    ).toBe(true);
    unsubPkg?.();

    // Round replay Next step
    const replayStep = exportReplaySteps[0]!;
    const receivedReplay: string[] = [];
    const unsubReplay = replayStep.subscribe?.(ctx, (e) => {
      if (e) receivedReplay.push(e.type);
    });
    await replayStep.performSkip?.(ctx);
    expect(receivedReplay).toEqual(["export:replay-step"]);
    expect(
      replayStep.isSatisfied?.(ctx, null, { type: "export:replay-step" }),
    ).toBe(true);
    unsubReplay?.();

    // Verify sub-tab bridges work across Export views
    const exportCompiled = compileTour("export");
    const packageBridge = exportCompiled.find(
      (item) =>
        item.step.id === "bridge-subtab-export:readiness-to-export:package",
    );
    expect(packageBridge).toBeDefined();
    exportView(draft).set("Readiness");
    const bridgeBaseline = packageBridge?.step.captureBaseline?.(ctx);
    await packageBridge?.step.performSkip?.(ctx);
    expect(exportView(draft).get()).toBe("Package");
    expect(packageBridge?.step.isSatisfied?.(ctx, bridgeBaseline, null)).toBe(
      true,
    );
  });

  it("shows preparing card and Retry/End tour on requiresRun failure, and recovers off-track analyzeView/exportView", async () => {
    const draft = createOrchardDraft();
    const sandboxRoot = document.createElement("div");
    const readinessCard = document.createElement("section");
    readinessCard.setAttribute("data-tour", "export-readiness-card");
    sandboxRoot.appendChild(readinessCard);
    document.body.appendChild(sandboxRoot);

    const user = userEvent.setup();
    const onEnd = vi.fn();

    try {
      // Without GenerationSelectionProvider, requiresRun surfaces a clean Retry/End tour error card.
      const { unmount } = render(
        <TourController
          launchId="export:readiness"
          draft={draft}
          stage="export"
          setStage={vi.fn()}
          sandboxRootRef={{ current: sandboxRoot }}
          sheetDock={null}
          stickyHeight={0}
          setPinToolbar={vi.fn()}
          onLaunchChange={vi.fn()}
          onEnd={onEnd}
        />,
      );

      expect(
        await screen.findByText(
          "No generation workspace is available for this tour step.",
        ),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "End tour" }));
      expect(onEnd).toHaveBeenCalledTimes(1);
      unmount();

      // With GenerationSelectionProvider + mocked live run, off-track exportView shows Return to step.
      const run: generationSelection.SavedGenerationRun = {
        id: "55555555555555555555555555555555",
        inputDigest: "a".repeat(64),
        resultDigest: "b".repeat(64),
      };
      vi.spyOn(generationClient, "newGenerationId").mockReturnValue(run.id);
      vi.spyOn(generationClient, "submitGeneration").mockResolvedValue(
        makeJob(run.id, "succeeded", 1_900_000_000),
      );
      vi.spyOn(generationClient, "readGenerationInput").mockResolvedValue({
        data: {},
        digest: run.inputDigest,
      });
      vi.spyOn(generationClient, "readGenerationResult").mockResolvedValue({
        data: {},
        digest: run.resultDigest,
      });
      vi.spyOn(
        generationSelection,
        "verifyGenerationSelection",
      ).mockResolvedValue(fakeReport);

      render(
        <generationSelection.GenerationSelectionProvider
          owner="test"
          storage="memory"
        >
          <TourController
            launchId="export:readiness"
            draft={draft}
            stage="export"
            setStage={vi.fn()}
            sandboxRootRef={{ current: sandboxRoot }}
            sheetDock={null}
            stickyHeight={0}
            setPinToolbar={vi.fn()}
            onLaunchChange={vi.fn()}
            onEnd={vi.fn()}
          />
        </generationSelection.GenerationSelectionProvider>,
      );

      expect(
        await screen.findByRole("heading", {
          name: "Review Export readiness and settings",
        }),
      ).toBeVisible();

      // Navigating to another Export sub-view triggers off-track recovery.
      act(() => {
        exportView(draft).set("Package");
      });
      expect(
        await screen.findByText("You navigated away from this step."),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Return to step" }));
      await waitFor(() => {
        expect(exportView(draft).get()).toBe("Readiness");
      });
    } finally {
      sandboxRoot.remove();
      emitTourEvent({ type: "export:replay-step" });
    }
  });

  it("says what it is preparing in plain words", async () => {
    vi.spyOn(generationClient, "submitGeneration").mockReturnValue(
      new Promise(() => {}),
    );
    const { unmount } = render(
      <generationSelection.GenerationSelectionProvider
        owner="preparing-copy"
        storage="memory"
      >
        <TourController
          launchId="export:readiness"
          draft={createOrchardDraft()}
          stage="export"
          setStage={vi.fn()}
          sandboxRootRef={{ current: document.body }}
          sheetDock={null}
          stickyHeight={0}
          setPinToolbar={vi.fn()}
          onLaunchChange={vi.fn()}
          onEnd={vi.fn()}
        />
      </generationSelection.GenerationSelectionProvider>,
    );
    expect(await screen.findByText("Preparing the tour game…")).toBeVisible();
    unmount();
  });
});
