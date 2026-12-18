import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft, signal } from "../studio-preview/draft";
import { fitSession } from "../studio-preview/fit-session";
import {
  decodeLinesDraft,
  type LinesDraft,
} from "../studio-preview/lines-draft";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import type { Stage } from "../studio-preview/registry";
import { targetSelection, targetView } from "../targets/live-mix-display";
import { compileTour } from "./catalog";
import { TourController } from "./controller";
import {
  activeTourEphemeralJobCount,
  cancelAllTourEphemeralJobs,
  registerTourEphemeralJob,
} from "./ephemeral-jobs";
import { generateSteps } from "./generate-tour";
import { optimizeSteps } from "./optimize-tour";
import { quickTourEntries } from "./quick-tour";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourGenerationSnapshot,
  type TourStepContext,
} from "./signals";
import { targetsSteps } from "./targets-tour";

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

  it("configures interactive Optimize steps in Quick Tour and emits optimize:replay when report is ready", async () => {
    const draft = createOrchardDraft();
    const { ctx } = createStepContext(draft, "optimize");
    const session = fitSession(draft);

    const quickStart = quickTourEntries.find(
      (entry) => entry.step.id === "quick-optimize-start",
    )?.step;
    const quickEvolution = quickTourEntries.find(
      (entry) => entry.step.id === "quick-optimize-evolution",
    )?.step;
    expect(quickStart?.kind).toBe("action");
    expect(quickEvolution?.kind).toBe("explain");
    expect(quickEvolution?.allowTargetInteraction).toBe(true);

    const runButton = document.createElement("button");
    runButton.setAttribute("data-tour", "optimize-run");
    const cardEl = document.createElement("div");
    cardEl.setAttribute("data-tour", "optimize-card");
    document.body.append(runButton, cardEl);

    try {
      await quickStart?.before?.(ctx, new AbortController().signal);
      expect(session.strategy.get()).toBe("genetic");
      expect(session.geneticConfig.get().preset).toBe("quick");

      const baseline = quickStart?.captureBaseline?.(ctx);
      expect(quickStart?.isSatisfied?.(ctx, baseline, null)).toBe(false);

      // Satisfies when genetic state enters running
      session.geneticState.set({
        kind: "running",
        cursor: 0,
        phase: "evolving",
        totalGenerations: 16,
        generationsCompleted: 0,
        trainingRounds: 256,
        holdoutRounds: 8192,
        totalEvaluated: 0,
        uniqueEvaluated: 0,
        baselineTraining: null,
        rejections: [],
        generations: [],
      });
      expect(quickStart?.isSatisfied?.(ctx, baseline, null)).toBe(true);

      // Emits optimize:replay once report is ready
      session.geneticState.set({
        kind: "report",
        comparison: {} as never,
        ranking: [],
        priorityDiverged: false,
      });
      const events: string[] = [];
      const unsub = subscribeTourEvent((event) => events.push(event.type));
      await quickEvolution?.before?.(ctx, new AbortController().signal);
      unsub();
      expect(events).toContain("optimize:replay");

      // Re-entering quick-optimize-start with isCompleted=false resets report back to idle for Try again
      await quickStart?.before?.(
        { ...ctx, isCompleted: false },
        new AbortController().signal,
      );
      expect(session.geneticState.get().kind).toBe("idle");
    } finally {
      runButton.remove();
      cardEl.remove();
    }
  });
});

describe("Generate stage tour steps and canonical reset", () => {
  it("resets mutated sandbox draft to canonical Orchard Free Spins when entering Generate", async () => {
    const draft = createOrchardDraft();
    // Mutate the sandbox draft as if the user edited Targets or applied an Optimize fit.
    draft.edit("Tour mutation", (value: LinesDraft) => ({
      ...value,
      featureWeights: value.featureWeights?.map(([id, weight]) =>
        id === "bell" ? ([id, weight + 10] as const) : ([id, weight] as const),
      ),
    }));
    expect(draft.dirty.get()).toBe(true);
    expect(
      draft.revision
        .get()
        .value.featureWeights?.find(([id]) => id === "bell")?.[1],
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
      draft.revision
        .get()
        .value.featureWeights?.find(([id]) => id === "bell")?.[1],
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
