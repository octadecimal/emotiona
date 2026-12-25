import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft, signal } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import { decodeLinesDraft, type LinesDraft } from "../model/lines-draft";
import {
  featureIndependentWeights,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { Stage } from "../model/registry";
import { targetSelection, targetView } from "../model/live-mix-display";
import { compileTour } from "./catalog";
import { TourController } from "./controller";
import {
  activeTourEphemeralJobCount,
  cancelAllTourEphemeralJobs,
  registerTourEphemeralJob,
} from "../runs/ephemeral-jobs";
import { generateSteps } from "./generate-tour";
import { optimizeSteps } from "./optimize-tour";
import { quickTourEntries } from "./quick-tour";
import {
  emitTourEvent,
  type TourGenerationSnapshot,
  type TourStepContext,
} from "../stage-kit/signals";
import { targetsSteps } from "./targets-tour";
import { runDemoChoreography, INITIAL_VIRTUAL_CURSOR } from "./virtual-cursor";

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
  generationValue: TourGenerationSnapshot | null = null,
): {
  readonly ctx: TourStepContext;
  readonly setGeneration: (next: TourGenerationSnapshot | null) => void;
} {
  const stageSignal = signal<Stage | undefined>(stageValue);
  const generationSignal = signal<TourGenerationSnapshot | null>(
    generationValue,
  );
  const ctx: TourStepContext = {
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
    generation: () => generationSignal.get(),
    generationSignal,
  };
  return {
    ctx,
    setGeneration: (next) => generationSignal.set(next),
  };
}

afterEach(async () => {
  await cancelAllTourEphemeralJobs();
  vi.restoreAllMocks();
});

describe("Targets stage tour steps", () => {
  it("compiles all 5 Targets steps and transitions to Optimize", () => {
    const compiled = compileTour("targets");
    expect(compiled.map((entry) => entry.step.id)).toEqual([
      "targets-intro",
      "targets-select-row",
      "targets-edit-share",
      "targets-feature-tab",
      "targets-features-explain",
    ]);
    expect(compiled[4]?.nextLaunchId).toBe("optimize");
    expect(compiled[4]?.nextLabel).toBe("Optimize");
  });

  it("verifies selection, share/lock edit, feature tab switch, and skip actions", async () => {
    const draft = createOrchardDraft();
    const { ctx } = createStepContext(draft, "targets");

    const selectStep = targetsSteps[1]!;
    const selectBaseline = selectStep.captureBaseline?.(ctx);
    expect(selectStep.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    // Selecting No win (range -1) must not satisfy the positive range step.
    draft.select(targetSelection({ range: -1 }));
    expect(selectStep.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    await selectStep.performSkip?.(ctx);
    expect(selectStep.isSatisfied?.(ctx, selectBaseline, null)).toBe(true);

    const editStep = targetsSteps[2]!;
    const editBaseline = editStep.captureBaseline?.(ctx);
    expect(editStep.isSatisfied?.(ctx, editBaseline, null)).toBe(false);

    // Pending invalid edits must not satisfy the step.
    draft.setPending(true, "targets");
    expect(editStep.isSatisfied?.(ctx, editBaseline, null)).toBe(false);
    draft.setPending(false);

    await editStep.performSkip?.(ctx);
    expect(editStep.isSatisfied?.(ctx, editBaseline, null)).toBe(true);

    const featureTabStep = targetsSteps[3]!;
    const featureBaseline = featureTabStep.captureBaseline?.(ctx);
    expect(featureTabStep.isSatisfied?.(ctx, featureBaseline, null)).toBe(
      false,
    );
    await featureTabStep.performSkip?.(ctx);
    expect(targetView(draft).get()).toBe("features");
    expect(featureTabStep.isSatisfied?.(ctx, featureBaseline, null)).toBe(true);
  });
});

describe("Optimize stage tour steps", () => {
  it.each(["Skip", "autoplay"] as const)(
    "completes automated sandbox Apply after a payout warning (%s)",
    async (operation) => {
      const draft = createOrchardDraft();
      const { ctx } = createStepContext(draft, "optimize");
      const session = fitSession(draft);
      const original = draft.revision.get();
      const apply = vi
        .spyOn(session, "apply")
        .mockImplementation(async (confirmed) => {
          if (!confirmed) {
            session.applying.set(true);
            await Promise.resolve();
            session.payoutWarnings.set([
              "Base · 0.5× is impossible with this game.",
            ]);
            session.applying.set(false);
            return;
          }
          draft.edit("Apply candidate fit", (current) => ({
            ...current,
            freeSpins: { ...orchardFreeSpins.freeSpins!, initialMultiplier: 4 },
          }));
          session.appliedRevision.set(draft.revision.get());
        });
      if (operation === "Skip") {
        const step = optimizeSteps.find(({ id }) => id === "optimize-apply");
        await step?.performSkip?.(ctx);
      } else {
        const button = document.createElement("button");
        button.dataset.tour = "optimize-apply";
        button.addEventListener("click", () => void apply());
        document.body.append(button);
        try {
          const step = quickTourEntries.find(
            ({ step }) => step.id === "quick-optimize-apply",
          )?.step;
          await runDemoChoreography(
            step?.demoActions ?? [],
            ctx,
            {
              getState: () => INITIAL_VIRTUAL_CURSOR,
              update: () => undefined,
              runSynthetic: (fn) => fn(),
              reduceMotion: true,
            },
            new AbortController().signal,
          );
        } finally {
          button.remove();
        }
      }
      expect(draft.revision.get()).not.toBe(original);
      expect(session.appliedRevision.get()).toBe(draft.revision.get());
    },
  );

  it("configures multi-layer Genetic (Quick) scope on Orchard Free Spins and verifies priority preset skip", async () => {
    const draft = createOrchardDraft();
    const { ctx } = createStepContext(draft, "optimize");
    const session = fitSession(draft);

    const introStep = optimizeSteps[0]!;
    await introStep.before?.(ctx, new AbortController().signal);
    expect(session.strategy.get()).toBe("genetic");
    expect(session.geneticScope.get()).toEqual({
      awards: true,
      reelCounts: true,
      baseWeights: false,
      featureWeights: true,
      stripArrangement: false,
      ruleAwards: false,
      gridRefillWeights: false,
      gridCollectWeights: false,
      freeSpinsRules: false,
    });
    expect(session.geneticConfig.get().preset).toBe("quick");

    const priorityStep = optimizeSteps[1]!;
    const baseline = priorityStep.captureBaseline?.(ctx);
    expect(priorityStep.isSatisfied?.(ctx, baseline, null)).toBe(false);
    await priorityStep.performSkip?.(ctx);
    expect(priorityStep.isSatisfied?.(ctx, baseline, null)).toBe(true);
  });

  it("advances candidate selection on optimize:candidate event and exposes interactive playback step", () => {
    const draft = createOrchardDraft();
    const { ctx } = createStepContext(draft, "optimize");
    const simulationStep = optimizeSteps[3]!;
    expect(simulationStep.id).toBe("optimize-simulation");
    expect(simulationStep.allowTargetInteraction).toBe(true);

    const selectStep = optimizeSteps[4]!;
    expect(selectStep.id).toBe("optimize-select-candidate");
    const received: string[] = [];
    const unsubscribe = selectStep.subscribe?.(ctx, (event) => {
      if (event) received.push(event.type);
    });
    emitTourEvent({ type: "optimize:candidate" });
    expect(received).toEqual(["optimize:candidate"]);
    expect(
      selectStep.isSatisfied?.(ctx, undefined, { type: "optimize:candidate" }),
    ).toBe(true);
    unsubscribe?.();
  });

  it("configures hands-free Optimize steps in Quick Tour with a detuned baseline and quick genetic preset", async () => {
    const draft = createOrchardDraft();
    const { ctx } = createStepContext(draft, "optimize");
    const session = fitSession(draft);

    const quickEvolve = quickTourEntries.find(
      (entry) => entry.step.id === "quick-optimize-evolve",
    )?.step;
    const quickChampions = quickTourEntries.find(
      (entry) => entry.step.id === "quick-optimize-champions",
    )?.step;
    const quickApply = quickTourEntries.find(
      (entry) => entry.step.id === "quick-optimize-apply",
    )?.step;
    expect(quickEvolve?.kind).toBe("explain");
    expect(quickEvolve?.allowTargetInteraction).toBe(true);
    expect(quickChampions?.kind).toBe("explain");
    expect(quickApply?.kind).toBe("explain");

    const cardEl = document.createElement("div");
    cardEl.setAttribute("data-tour", "optimize-card");
    document.body.append(cardEl);

    try {
      await quickEvolve?.before?.(ctx, new AbortController().signal);
      expect(session.strategy.get()).toBe("genetic");
      expect(session.geneticConfig.get().preset).toBe("quick");
      expect(draft.revision.get().value.freeSpins?.initialMultiplier).toBe(1);
    } finally {
      cardEl.remove();
    }
  });
});

describe("Generate stage tour steps and canonical reset", () => {
  it("resets mutated sandbox draft to canonical Orchard Free Spins when entering Generate", async () => {
    const draft = createOrchardDraft();
    // Mutate the sandbox draft as if the user edited Targets or applied an Optimize fit.
    draft.edit("Tour mutation", (value: LinesDraft) =>
      withFeatureIndependentWeights(
        value,
        featureIndependentWeights(value)?.map(([id, weight]) =>
          id === "bell"
            ? ([id, weight + 10] as const)
            : ([id, weight] as const),
        ),
      ),
    );
    expect(draft.dirty.get()).toBe(true);
    expect(
      featureIndependentWeights(draft.revision.get().value)?.find(
        ([id]) => id === "bell",
      )?.[1],
    ).toBe(50);

    const sandboxRoot = document.createElement("div");
    const budgetEl = document.createElement("form");
    budgetEl.setAttribute("data-tour", "generate-budget");
    sandboxRoot.appendChild(budgetEl);
    document.body.appendChild(sandboxRoot);

    const rootRef = { current: sandboxRoot };
    const setStage = vi.fn();

    render(
      <TourController
        launchId="generate"
        draft={draft}
        canonicalDraft={() => decodeLinesDraft(orchardFreeSpins)}
        stage="generate"
        setStage={setStage}
        sandboxRootRef={rootRef}
        sheetDock={null}
        stickyHeight={0}
        setPinToolbar={vi.fn()}
        onLaunchChange={vi.fn()}
        onEnd={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      await screen.findByRole("heading", {
        name: "Frozen snapshots and Standard budgets",
      }),
    ).toBeVisible();
    expect(draft.dirty.get()).toBe(false);
    expect(
      featureIndependentWeights(draft.revision.get().value)?.find(
        ([id]) => id === "bell",
      )?.[1],
    ).toBe(40);

    sandboxRoot.remove();
  });

  it("verifies Generate action predicates and skip fallbacks", () => {
    const draft = createOrchardDraft();
    const { ctx, setGeneration } = createStepContext(draft, "generate", {
      owner: "test",
      current: null,
      report: null,
      saved: [],
    });

    const startStep = generateSteps[1]!;
    const startBaseline = startStep.captureBaseline?.(ctx);
    expect(startStep.isSatisfied?.(ctx, startBaseline, null)).toBe(false);
    expect(
      startStep.isSatisfied?.(ctx, startBaseline, {
        type: "generate:started",
        jobId: "job-1",
      }),
    ).toBe(true);

    const simulationStep = generateSteps[2]!;
    expect(simulationStep.id).toBe("generate-simulation");
    expect(simulationStep.allowTargetInteraction).toBe(true);

    const vesselStep = generateSteps[3]!;
    expect(
      vesselStep.isSatisfied?.(ctx, null, { type: "generate:vessel" }),
    ).toBe(true);

    const savedStep = generateSteps[4]!;
    const savedBaseline = savedStep.captureBaseline?.(ctx);
    expect(savedStep.isSatisfied?.(ctx, savedBaseline, null)).toBe(false);
    setGeneration({
      owner: "test",
      current: {
        id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        inputDigest: "0".repeat(64),
        resultDigest: "1".repeat(64),
      },
      report: {} as TourGenerationSnapshot["report"],
      saved: [
        {
          id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          inputDigest: "0".repeat(64),
          resultDigest: "1".repeat(64),
        },
      ],
    });
    expect(savedStep.isSatisfied?.(ctx, savedBaseline, null)).toBe(true);

    const weightsStep = generateSteps[5]!;
    expect(
      weightsStep.isSatisfied?.(ctx, null, { type: "generate:weights" }),
    ).toBe(true);
  });
});

describe("Quick Tour 10,000-seed search handoff", () => {
  const coldOpenRun = {
    id: "c".repeat(32),
    inputDigest: "0".repeat(64),
    resultDigest: "1".repeat(64),
  };
  const standardRun = { ...coldOpenRun, id: "d".repeat(32) };

  function quickStep(id: string) {
    const step = quickTourEntries.find((entry) => entry.step.id === id)?.step;
    if (!step) throw new Error(`Missing quick tour step ${id}`);
    return step;
  }

  function snapshot(
    saved: TourGenerationSnapshot["saved"],
  ): TourGenerationSnapshot {
    return { owner: "test", current: coldOpenRun, report: null, saved };
  }

  /** Mounts the Generate controls and counts searches, each starting `job-N`. */
  function mountGenerate() {
    const draft = createOrchardDraft();
    const { ctx, setGeneration } = createStepContext(
      draft,
      "generate",
      snapshot([coldOpenRun]),
    );
    const root = document.createElement("div");
    root.innerHTML = `
      <button data-tour="generate-start">Start search</button>
      <div data-tour="generate-discovery"></div>
      <div data-tour="generate-vessels"></div>`;
    document.body.append(root);
    let searches = 0;
    root.querySelector("button")?.addEventListener("click", () => {
      searches += 1;
      emitTourEvent({ type: "generate:started", jobId: `job-${searches}` });
    });
    return {
      searches: () => searches,
      enter: (id: string) =>
        Promise.resolve(
          quickStep(id).before?.(ctx, new AbortController().signal),
        ),
      play: (id: string) =>
        runDemoChoreography(
          quickStep(id).demoActions ?? [],
          ctx,
          {
            getState: () => INITIAL_VIRTUAL_CURSOR,
            update: () => undefined,
            runSynthetic: (fn) => fn(),
            reduceMotion: true,
          },
          new AbortController().signal,
        ),
      finishSearch: () => {
        setGeneration(snapshot([standardRun, coldOpenRun]));
        emitTourEvent({ type: "generate:completed", runId: standardRun.id });
      },
      unmount: () => root.remove(),
    };
  }

  it("ignores the saved cold-open run and relaunches on Retry after a failed search", async () => {
    const tour = mountGenerate();
    try {
      await tour.enter("quick-generate-start");
      const failing = tour.enter("quick-generate-discovery");
      const rejected = expect(failing).rejects.toThrow(/Retry/u);
      await vi.waitFor(() => expect(tour.searches()).toBe(1));
      // Another job's failure does not end the wait for this one.
      emitTourEvent({ type: "generate:failed", jobId: "someone-else" });
      emitTourEvent({ type: "generate:failed", jobId: "job-1" });
      await rejected;

      const retried = tour.enter("quick-generate-discovery");
      await vi.waitFor(() => expect(tour.searches()).toBe(2));
      tour.finishSearch();
      await retried;

      await tour.enter("quick-generate-vessels");
      expect(tour.searches()).toBe(2);
    } finally {
      tour.unmount();
    }
  });

  it("never submits a second search when Step 7 is revisited while one runs or after it completed", async () => {
    const tour = mountGenerate();
    try {
      await tour.enter("quick-generate-start");
      await tour.play("quick-generate-start");
      expect(tour.searches()).toBe(1);

      // Back to Step 7 and Next again with the search still running.
      await tour.enter("quick-generate-start");
      await tour.play("quick-generate-start");
      const discovery = tour.enter("quick-generate-discovery");
      await Promise.resolve();
      expect(tour.searches()).toBe(1);
      tour.finishSearch();
      await discovery;

      // Back to Step 7 and Next again with the search completed.
      await tour.enter("quick-generate-start");
      await tour.play("quick-generate-start");
      await tour.enter("quick-generate-discovery");
      await tour.enter("quick-generate-vessels");
      expect(tour.searches()).toBe(1);
    } finally {
      tour.unmount();
    }
  });

  it("reports at once when no search can be started", async () => {
    const tour = mountGenerate();
    try {
      await tour.enter("quick-generate-start");
      document.querySelector('[data-tour="generate-start"]')?.remove();
      await expect(tour.enter("quick-generate-discovery")).rejects.toThrow(
        /Retry/u,
      );
    } finally {
      tour.unmount();
    }
  });
});

describe("Ephemeral tour job cancellation registry", () => {
  it("cancels all active ephemeral Optimize and Generate jobs on tour exit and clears registry", async () => {
    const cancelOptimize = vi.fn().mockResolvedValue(undefined);
    const cancelGenerate = vi.fn().mockResolvedValue(undefined);

    const unregisterOpt = registerTourEphemeralJob("opt-job", cancelOptimize);
    registerTourEphemeralJob("gen-job", cancelGenerate);
    expect(activeTourEphemeralJobCount()).toBe(2);

    // Unregistering a completed job prevents it from being cancelled later.
    unregisterOpt();
    expect(activeTourEphemeralJobCount()).toBe(1);

    await cancelAllTourEphemeralJobs();
    expect(cancelOptimize).not.toHaveBeenCalled();
    expect(cancelGenerate).toHaveBeenCalledTimes(1);
    expect(activeTourEphemeralJobCount()).toBe(0);
  });
});
