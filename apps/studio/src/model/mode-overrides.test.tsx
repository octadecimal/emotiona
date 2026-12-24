import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { preserveFeatureTrigger } from "../library/feature-trigger";
import {
  adoptLibraryParts,
  exportDefinition,
  previewDefinition,
} from "../library/imports";
import { resolveLines } from "../round-contract/resolution";
import { fullLayout } from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "./draft";
import { resolveGeneticCandidate } from "../fit/fit-candidate";
import {
  defaultGeneticScope,
  fitGeneticSettings,
  geneticPresets,
} from "../fit/fit-settings";
import { fitPresets } from "../fit/fit-ranking";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
  linesMode,
  withoutFreeSpins,
} from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { gameView } from "./lines-game-view";
import * as scenarioClient from "../editor/lines-scenario-client";
import { orchardLines } from "./lines-starter";
import {
  detachAllSections,
  editModeSection,
  effectiveModeId,
  enabledModes,
  featureIndependentWeights,
  inheritedFromBaseForDraft,
  overrideSection,
  resolveModeDraft,
  revertAllSections,
  revertSection,
} from "./mode-overrides";
import { orchardFreeSpins } from "./orchard-free-spins";
import { solarWays } from "./showcase-starters";
import { pocketFreeSpins } from "./pocket-lines";
import { studioRegistry } from "../studio/production";
import { adoptRevisionParts } from "../studio/saved-history";
import { StudioShell } from "../studio/shell";
import { defaultAnteBetMode } from "./wager-modes";

afterEach(() => {
  vi.restoreAllMocks();
});

function renderGameShell(initialDraft: LinesDraft) {
  const initial = decodeLinesDraft(structuredClone(initialDraft));
  const draft = createStudioDraft(initial, decodeLinesDraft, linesMode.id);
  const view = render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={{
        id: "mode-test",
        name: "Mode Test",
        label: "Mode Test",
        kind: "template",
        input: () => initial,
      }}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );
  return { draft, ...view };
}

describe("mode-overrides pure model & v8 cutover", () => {
  it("resolves inherited vs overridden sections, keeps layout game-wide, and blocks editing inherited sections", () => {
    const base = decodeLinesDraft(structuredClone(pocketFreeSpins));
    const initial = resolveModeDraft(base, "free-spins");
    expect(initial.isChild).toBe(true);
    expect(initial.modeLabel).toBe("Free Spins");
    expect(initial.inherited).toEqual({
      reels: true,
      paytable: true,
      lines: true,
      winRules: true,
      gridEffects: true,
    });
    expect(initial.draft.awards).toEqual(base.awards);

    // Refuses to silently mutate Base when viewing an inherited child section.
    expect(() =>
      editModeSection(base, "free-spins", "paytable", (modeDraft) => ({
        ...modeDraft,
        awards: modeDraft.awards.map((a) => ({ ...a, multiplier: "9" })),
      })),
    ).toThrow(/Override Free Spins paytable before editing/u);

    // Override paytable -> edit only Free Spins -> revert to Base.
    const overridden = overrideSection(base, "free-spins", "paytable");
    const edited = decodeLinesDraft(
      editModeSection(overridden, "free-spins", "paytable", (modeDraft) => ({
        ...modeDraft,
        awards: modeDraft.awards.map((award) =>
          award.symbolId === "cherry" && award.count === 5
            ? { ...award, multiplier: "12" }
            : award,
        ),
      })),
    );
    expect(
      edited.awards.find((a) => a.symbolId === "cherry" && a.count === 5)
        ?.multiplier,
    ).toBe("3");
    expect(
      resolveModeDraft(edited, "free-spins").draft.awards.find(
        (a) => a.symbolId === "cherry" && a.count === 5,
      )?.multiplier,
    ).toBe("12");
    expect(inheritedFromBaseForDraft(edited)).toEqual({
      "free-spins": {
        source: true,
        awards: false,
        lines: true,
        winRules: true,
        gridEffects: true,
      },
    });

    // Detach all sections -> every flag becomes false; revert all restores inheritance.
    const detached = decodeLinesDraft(detachAllSections(edited, "free-spins"));
    expect(inheritedFromBaseForDraft(detached)).toEqual({
      "free-spins": {
        source: false,
        awards: false,
        lines: false,
        winRules: false,
        gridEffects: false,
      },
    });
    expect(detached.modeOverrides?.["free-spins"]?.gridEffects).toBeNull();

    const revertedPay = revertSection(detached, "free-spins", "paytable");
    expect(resolveModeDraft(revertedPay, "free-spins").inherited.paytable).toBe(
      true,
    );
    const revertedAll = revertAllSections(detached, "free-spins");
    expect(revertedAll.modeOverrides).toBeUndefined();
  });

  it("excludes disabled feature overrides from canonical math and keeps base-only games on v1/v3/v4/v6", async () => {
    const baseOnly = decodeLinesDraft(structuredClone(orchardLines));
    expect(JSON.parse(linesAuthoringJson(baseOnly))).toMatchObject({
      evaluatorVersion: 1,
    });
    expect(
      JSON.parse(
        linesAuthoringJson(
          decodeLinesDraft({ ...orchardLines, source: "independent" }),
        ),
      ),
    ).toMatchObject({ evaluatorVersion: 3 });
    expect(
      JSON.parse(
        linesAuthoringJson(
          decodeLinesDraft({ ...orchardLines, winRules: classicWinRules }),
        ),
      ),
    ).toMatchObject({ evaluatorVersion: 4 });
    expect(
      JSON.parse(
        linesAuthoringJson(
          decodeLinesDraft({
            ...orchardLines,
            winRules: { ...classicWinRules, layout: fullLayout },
          }),
        ),
      ),
    ).toMatchObject({ evaluatorVersion: 6 });

    // A dormant override for a disabled feature mode MUST NEVER enter canonical math or switch to v8.
    const withDisabledOverride = decodeLinesDraft({
      ...orchardLines,
      modeOverrides: {
        "free-spins": {
          paytable: {
            awards: orchardLines.awards.map((a) => ({
              ...a,
              multiplier: "99",
            })),
          },
        },
      },
    });
    const baseHash = (await resolveLines(linesAuthoringJson(baseOnly)))
      .mathHash;
    const disabledOverrideJson = linesAuthoringJson(withDisabledOverride);
    expect(JSON.parse(disabledOverrideJson)).toMatchObject({
      evaluatorVersion: 1,
      modes: [{ id: "base" }],
    });
    expect((await resolveLines(disabledOverrideJson)).mathHash).toBe(baseHash);

    // withoutFreeSpins removes both freeSpins and its overrides cleanly.
    const stripped = withoutFreeSpins(
      decodeLinesDraft(structuredClone(orchardFreeSpins)),
    );
    expect(stripped.freeSpins).toBeUndefined();
    expect(stripped.modeOverrides).toBeUndefined();
    expect(JSON.parse(linesAuthoringJson(stripped))).toMatchObject({
      evaluatorVersion: 1,
    });
  });

  it("emits Evaluator 8 for Orchard Free Spins, Pocket Free Spins, and Grid Effects + validates with [modeId · section] errors", async () => {
    for (const fixture of [orchardFreeSpins, pocketFreeSpins]) {
      const json = linesAuthoringJson(fixture);
      const parsed = JSON.parse(json) as {
        evaluatorVersion: number;
        dimensions: { reels: number; rows: number };
        features: unknown[];
      };
      expect(parsed.evaluatorVersion).toBe(8);
      expect(parsed.dimensions).toEqual({ reels: 5, rows: 3 });
      expect(parsed.features).toHaveLength(1);
      const resolved = await resolveLines(json);
      expect(resolved.snapshot.evaluatorVersion).toBe(8);
      expect(resolved.composed?.features).toHaveLength(1);
    }

    // Rejects per-mode layout override with [modeId · winRules].
    expect(() =>
      decodeLinesDraft({
        ...pocketFreeSpins,
        modeOverrides: {
          "free-spins": {
            winRules: { ...classicWinRules, layout: fullLayout },
          },
        },
      }),
    ).toThrow(/\[free-spins · winRules\]/u);

    // Rejects invalid override strip with [modeId · reels].
    expect(() =>
      decodeLinesDraft({
        ...pocketFreeSpins,
        modeOverrides: {
          "free-spins": {
            reels: {
              source: "cyclic",
              strips: [
                ["unknown-sym"],
                ["cherry"],
                ["cherry"],
                ["cherry"],
                ["cherry"],
              ],
            },
          },
        },
      }),
    ).toThrow(/\[free-spins · reels\]/u);

    // Rejects disabled symbol in overridden paytable with [modeId · paytable].
    expect(() =>
      decodeLinesDraft({
        ...pocketFreeSpins,
        modeOverrides: {
          "free-spins": {
            paytable: {
              awards: [{ symbolId: "nonexistent", count: 3, multiplier: "2" }],
            },
          },
        },
      }),
    ).toThrow(/\[free-spins · paytable\]/u);

    // Rejects duplicate active line geometry in overridden lines with [modeId · lines].
    expect(() =>
      decodeLinesDraft({
        ...pocketFreeSpins,
        modeOverrides: {
          "free-spins": {
            lines: [
              { id: "a", rows: [1, 1, 1, 1, 1] },
              { id: "b", rows: [1, 1, 1, 1, 1] },
            ],
          },
        },
      }),
    ).toThrow(/\[free-spins · lines\]/u);
  });

  it("normalizes legacy featureWeights on decode and previewDefinition while rejecting dual definitions", () => {
    const legacy = decodeLinesDraft({
      ...pocketFreeSpins,
      featureWeights: [
        ["cherry", 7],
        ["lemon", 3],
      ],
    });
    expect(featureIndependentWeights(legacy)).toEqual([
      ["cherry", 7],
      ["lemon", 3],
    ]);
    expect("featureWeights" in legacy).toBe(false);

    // Reject specifying both legacy featureWeights and modeOverrides reels.
    expect(() =>
      decodeLinesDraft({
        ...legacy,
        featureWeights: [
          ["cherry", 2],
          ["lemon", 2],
        ],
      }),
    ).toThrow(/\[free-spins · reels\]/u);

    // previewDefinition accepts older JSON with legacy featureWeights and rejects unknown keys.
    const exported = JSON.parse(exportDefinition(pocketFreeSpins)) as {
      format: string;
      version: number;
      units: string;
      draft: Record<string, unknown>;
    };
    const legacyJson = JSON.stringify({
      ...exported,
      draft: {
        ...exported.draft,
        featureWeights: [
          ["cherry", 9],
          ["lemon", 1],
        ],
      },
    });
    const imported = previewDefinition(legacyJson);
    expect(featureIndependentWeights(imported)).toEqual([
      ["cherry", 9],
      ["lemon", 1],
    ]);

    const badJson = JSON.stringify({
      ...exported,
      draft: {
        ...exported.draft,
        featureWeights: [["cherry", 9]],
        unexpectedFlag: true,
      },
    });
    expect(() => previewDefinition(badJson)).toThrow(/unexpectedFlag/u);
  });

  it("applies cross-mode changeSymbolParticipation, preserveFeatureTrigger, and adoptLibraryParts safely", () => {
    // Override Free Spins with cyclic strips + paytable containing diamond.
    let draft = decodeLinesDraft({
      ...orchardLines,
      winRules: classicWinRules,
      freeSpins: orchardFreeSpins.freeSpins,
    });
    draft = overrideSection(draft, "free-spins", "reels");
    draft = overrideSection(draft, "free-spins", "paytable");
    draft = decodeLinesDraft(
      editModeSection(draft, "free-spins", "reels", (m) => ({
        ...m,
        lockedStops: [{ reel: 0, stop: m.strips[0]!.indexOf("diamond") }],
      })),
    );

    // Locked stop in Free Spins override blocks disabling diamond.
    expect(() =>
      changeSymbolParticipation(draft, "diamond", "disable", "seven"),
    ).toThrow(/\[free-spins · reels\] Unlock/u);

    // Unlocking allows remapping across BOTH Base and Free Spins overrides.
    const unlocked = decodeLinesDraft(
      editModeSection(draft, "free-spins", "reels", (m) => ({
        ...m,
        lockedStops: [],
      })),
    );
    const disabled = decodeLinesDraft(
      changeSymbolParticipation(unlocked, "diamond", "disable", "seven"),
    );
    expect(disabled.strips.flat()).not.toContain("diamond");
    expect(
      disabled.modeOverrides?.["free-spins"]?.reels?.strips.flat(),
    ).not.toContain("diamond");
    expect(
      disabled.modeOverrides?.["free-spins"]?.paytable?.awards.some(
        (a) => a.symbolId === "diamond",
      ),
    ).toBe(false);

    // Win Rules symbol reference in child mode blocks symbol removal.
    const withChildRule = decodeLinesDraft({
      ...unlocked,
      modeOverrides: {
        "free-spins": {
          winRules: {
            ...classicWinRules,
            wilds: [{ symbolId: "diamond", ownPay: false, excludes: [] }],
          },
        },
      },
    });
    expect(() =>
      changeSymbolParticipation(withChildRule, "diamond", "disable", "seven"),
    ).toThrow(/\[free-spins · winRules\]/u);

    // preserveFeatureTrigger checks overridden cyclic Free Spins retrigger independently of Base.
    const cyclicOverride = decodeLinesDraft(
      editModeSection(
        overrideSection(
          decodeLinesDraft(structuredClone(orchardFreeSpins)),
          "free-spins",
          "reels",
        ),
        "free-spins",
        "reels",
        (m) => ({
          ...m,
          source: "cyclic",
          strips: orchardFreeSpins.strips,
        }),
      ),
    );
    const removedFeatureTrigger = decodeLinesDraft(
      editModeSection(cyclicOverride, "free-spins", "reels", (m) => ({
        ...m,
        strips: m.strips.map((strip) =>
          strip.map((sym) => (sym === "star" ? "cherry" : sym)),
        ),
      })),
    );
    expect(() =>
      preserveFeatureTrigger(cyclicOverride, removedFeatureTrigger),
    ).toThrow(/Free Spins retrigger/u);

    // adoptLibraryParts rejects partial adoption from v8 feature template and preserves modeOverrides on destination.
    expect(() =>
      adoptLibraryParts(orchardLines, orchardFreeSpins, ["reels"], {}),
    ).toThrow(/Fork the full template/u);

    const adopted = adoptLibraryParts(
      decodeLinesDraft(structuredClone(orchardFreeSpins)),
      decodeLinesDraft(structuredClone(orchardLines)),
      ["lines"],
      {},
    );
    expect(featureIndependentWeights(adopted)).toEqual(
      featureIndependentWeights(orchardFreeSpins),
    );
  });

  it("wires inheritedFromBase into fitGeneticSettings and preserves modeOverrides in resolveGeneticCandidate", async () => {
    const base = decodeLinesDraft(structuredClone(orchardFreeSpins));
    const overriddenPay = decodeLinesDraft(
      editModeSection(
        overrideSection(base, "free-spins", "paytable"),
        "free-spins",
        "paytable",
        (m) => ({
          ...m,
          awards: m.awards.map((a) =>
            a.symbolId === "cherry" && a.count === 3
              ? { ...a, multiplier: "1.5" }
              : a,
          ),
        }),
      ),
    );
    const settings = fitGeneticSettings(
      overriddenPay,
      defaultGeneticScope(overriddenPay),
      geneticPresets.quick,
      fitPresets.rtp.weights,
      Array<number>(32).fill(5),
    );
    expect(settings.inheritedFromBase).toEqual({
      "free-spins": {
        source: false,
        awards: false,
        lines: true,
        winRules: true,
        gridEffects: true,
      },
    });

    const expectedNext = decodeLinesDraft({
      ...overriddenPay,
      awards: overriddenPay.awards.map((a) =>
        a.symbolId === "seven" && a.count === 5 ? { ...a, multiplier: "5" } : a,
      ),
    });
    const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
      .mathHash;
    const candidate = await resolveGeneticCandidate(
      overriddenPay,
      {
        snapshotHash: expectedHash,
        edits: {
          awards: [{ symbolId: "seven", count: 5, amount: "5000000" }],
          counts: [],
          baseWeights: [],
          featureWeights: [],
          stripArrangements: [],
        },
      },
      settings,
    );
    // Base award changed while Free Spins overridden paytable stayed intact.
    expect(
      candidate.awards.find((a) => a.symbolId === "seven" && a.count === 5)
        ?.multiplier,
    ).toBe("5");
    expect(
      resolveModeDraft(candidate, "free-spins").draft.awards.find(
        (a) => a.symbolId === "cherry" && a.count === 3,
      )?.multiplier,
    ).toBe("1.5");
  });
});

describe("Reactive ModeSelector, ModeInheritanceBar, and per-mode Game tabs", () => {
  it("memoizes enabledModes for referential stability and falls back to base on disable/undo", () => {
    const base = decodeLinesDraft(structuredClone(orchardLines));
    const editedBase = decodeLinesDraft({
      ...base,
      awards: base.awards.map((a) =>
        a.symbolId === "cherry" && a.count === 3
          ? { ...a, multiplier: "2" }
          : a,
      ),
    });
    // Exact same frozen array reference across unrelated edits.
    expect(enabledModes(base)).toBe(enabledModes(editedBase));

    const fs1 = decodeLinesDraft(structuredClone(orchardFreeSpins));
    const fs2 = decodeLinesDraft(structuredClone(pocketFreeSpins));
    expect(enabledModes(fs1)).toBe(enabledModes(fs2));
    expect(enabledModes(fs1)).toEqual([
      { id: "base", label: "Base game" },
      { id: "free-spins", label: "Free Spins" },
    ]);

    expect(effectiveModeId(fs1, "free-spins")).toBe("free-spins");
    expect(effectiveModeId(base, "free-spins")).toBe("base");
  });

  it("updates hero ModeSelector reactively, enforces read-only inherited tabs, supports Override/Edit/Undo/Redo/Revert, and sends modeId in Win Rules", async () => {
    const scenarioSpy = vi
      .spyOn(scenarioClient, "evaluateScenario")
      .mockResolvedValue({
        total: 1_000_000n,
        trace: [],
        candidates: [],
      });
    const user = userEvent.setup();
    const { draft } = renderGameShell(orchardLines);

    // Base-only game shows only Base game in ModeSelector.
    const modeSelect = screen.getByLabelText("Game mode");
    expect(modeSelect).toHaveValue("base");
    expect(within(modeSelect).getAllByRole("option")).toHaveLength(1);

    // Enable Free Spins -> ModeSelector reactively gains Free Spins.
    await user.click(screen.getByRole("button", { name: "Features" }));
    await user.click(
      await screen.findByRole("button", { name: "Enable Free Spins" }),
    );
    expect(within(modeSelect).getAllByRole("option")).toHaveLength(2);

    // Switch to Free Spins mode and open Paytable.
    await user.selectOptions(modeSelect, "free-spins");
    expect(modeSelect).toHaveValue("free-spins");
    await user.click(screen.getByRole("button", { name: "Paytable" }));

    const payBar = screen.getByRole("region", {
      name: "Free Spins inheritance",
    });
    expect(payBar).toHaveTextContent("Inherited from Base game");
    // While inherited, progression buttons are disabled (read-only).
    expect(screen.getByRole("button", { name: "Gentle" })).toBeDisabled();

    // Override paytable -> single-step undo label includes active mode name.
    await user.click(within(payBar).getByRole("button", { name: "Override" }));
    expect(payBar).toHaveTextContent("Overridden in Free Spins");
    expect(draft.history.get().labels.at(-1)).toBe(
      "Override Free Spins paytable",
    );
    expect(screen.getByRole("button", { name: "Gentle" })).toBeEnabled();

    // Edit Cherry 3 matches in Free Spins only -> Base stays untouched.
    await user.click(
      screen.getByRole("button", { name: /Cherry, 3 matches/u }),
    );
    await user.click(screen.getByRole("switch", { name: "Lock" }));
    const amountInput = screen.getByLabelText("Award ×");
    await user.clear(amountInput);
    await user.type(amountInput, "7");
    await user.click(
      within(
        screen.getByRole("complementary", { name: "Inspector" }),
      ).getByRole("button", { name: "Apply & lock" }),
    );

    expect(
      draft.revision
        .get()
        .value.awards.find((a) => a.symbolId === "cherry" && a.count === 3)
        ?.multiplier,
    ).toBe("0.1");
    expect(
      resolveModeDraft(
        draft.revision.get().value,
        "free-spins",
      ).draft.awards.find((a) => a.symbolId === "cherry" && a.count === 3)
        ?.multiplier,
    ).toBe("7");
    expect(draft.history.get().labels.at(-1)).toContain("Free Spins");

    // Undo and redo preserve per-mode edit cleanly.
    act(() => draft.undo());
    expect(
      resolveModeDraft(
        draft.revision.get().value,
        "free-spins",
      ).draft.awards.find((a) => a.symbolId === "cherry" && a.count === 3)
        ?.multiplier,
    ).toBe("0.1");
    act(() => draft.redo());
    expect(
      resolveModeDraft(
        draft.revision.get().value,
        "free-spins",
      ).draft.awards.find((a) => a.symbolId === "cherry" && a.count === 3)
        ?.multiplier,
    ).toBe("7");

    // Revert paytable to Base.
    await user.click(
      within(payBar).getByRole("button", { name: "Revert to Base" }),
    );
    expect(payBar).toHaveTextContent("Inherited from Base game");
    expect(draft.history.get().labels.at(-1)).toBe(
      "Revert Free Spins paytable to Base",
    );

    // Check Paylines read-only when inherited, then Override and Add line.
    await user.click(screen.getByRole("button", { name: "Paylines" }));
    const linesBar = screen.getByRole("region", {
      name: "Free Spins inheritance",
    });
    expect(linesBar).toHaveTextContent("Inherited from Base game");
    expect(screen.getByRole("button", { name: "Add line" })).toBeDisabled();
    await user.click(
      within(linesBar).getByRole("button", { name: "Override" }),
    );
    expect(screen.getByRole("button", { name: "Add line" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(draft.revision.get().value.lines).toHaveLength(5);
    expect(
      resolveModeDraft(draft.revision.get().value, "free-spins").draft.lines,
    ).toHaveLength(6);

    // Check Win Rules passes modeId: "free-spins" to /api/studio/lines-scenario.
    scenarioSpy.mockClear();
    await user.click(screen.getByRole("button", { name: "Win rules" }));
    await waitFor(() => {
      expect(scenarioSpy).toHaveBeenCalled();
    });
    const lastBody = scenarioSpy.mock.calls.at(-1)?.[0] ?? "";
    expect(JSON.parse(lastBody)).toMatchObject({ modeId: "free-spins" });

    // Check Overview bar shows Overridden summary and Detach all works.
    await user.click(screen.getByRole("button", { name: "Overview" }));
    const overviewBar = screen.getByRole("region", {
      name: "Free Spins inheritance",
    });
    expect(overviewBar).toHaveTextContent(
      "Overridden in Free Spins · Paylines",
    );
    await user.click(
      within(overviewBar).getByRole("button", { name: "Detach all" }),
    );
    expect(draft.history.get().labels.at(-1)).toBe(
      "Detach all Free Spins sections",
    );

    // Disabling Free Spins automatically falls back ModeSelector to Base game.
    await user.click(screen.getByRole("button", { name: "Features" }));
    await user.click(
      screen.getByRole("button", { name: "Disable Free Spins" }),
    );
    expect(modeSelect).toHaveValue("base");
    expect(within(modeSelect).getAllByRole("option")).toHaveLength(1);
    gameView(draft).set("Paytable");
    expect(
      screen.queryByRole("region", { name: "Free Spins inheritance" }),
    ).toBeNull();
  });

  it("supports per-mode Reels override, Win Rules override, and saved-history revision adoption of modeOverrides", async () => {
    vi.spyOn(scenarioClient, "evaluateScenario").mockResolvedValue({
      total: 1_000_000n,
      trace: [],
      candidates: [],
    });
    const user = userEvent.setup();
    const { draft } = renderGameShell(pocketFreeSpins);

    // Switch to Free Spins mode and open Reels.
    const modeSelect = screen.getByLabelText("Game mode");
    await user.selectOptions(modeSelect, "free-spins");
    await user.click(screen.getByRole("button", { name: "Reels" }));

    const reelsBar = screen.getByRole("region", {
      name: "Free Spins inheritance",
    });
    expect(reelsBar).toHaveTextContent("Inherited from Base game");
    expect(
      screen.getByRole("button", { name: "Rebuild this reel" }),
    ).toBeDisabled();

    // Override Free Spins reels and switch draw source to independent without mutating Base.
    await user.click(
      within(reelsBar).getByRole("button", { name: "Override" }),
    );
    expect(reelsBar).toHaveTextContent("Overridden in Free Spins");
    expect(draft.history.get().labels.at(-1)).toBe("Override Free Spins reels");
    expect(
      screen.getByRole("button", { name: "Rebuild this reel" }),
    ).toBeEnabled();

    await user.selectOptions(
      screen.getByLabelText("Draw source"),
      "independent",
    );
    expect(draft.revision.get().value.source).toBe("cyclic");
    expect(
      resolveModeDraft(draft.revision.get().value, "free-spins").draft.source,
    ).toBe("independent");
    expect(draft.history.get().labels.at(-1)).toContain("Free Spins");

    // Override Win Rules for Free Spins -> change Across rules -> Base stays untouched.
    await user.click(screen.getByRole("button", { name: "Win rules" }));
    const rulesBar = screen.getByRole("region", {
      name: "Free Spins inheritance",
    });
    expect(rulesBar).toHaveTextContent("Inherited from Base game");
    expect(screen.getByLabelText("Award resolution")).toBeDisabled();

    await user.click(
      within(rulesBar).getByRole("button", { name: "Override" }),
    );
    expect(rulesBar).toHaveTextContent("Overridden in Free Spins");
    await user.selectOptions(
      screen.getByLabelText("Award resolution"),
      "highest",
    );
    await user.click(screen.getByRole("button", { name: "Apply win rules" }));
    expect(draft.revision.get().value.winRules?.between).toBe("sum");
    expect(
      resolveModeDraft(draft.revision.get().value, "free-spins").draft.winRules
        ?.between,
    ).toBe("highest");

    // saved-history revision adoption carries modeOverrides when adopting features and preserves them when adopting lines.
    const withOverrides = draft.revision.get().value;
    const plainPocket = decodeLinesDraft(structuredClone(pocketFreeSpins));
    const adoptedFeatures = adoptRevisionParts(plainPocket, withOverrides, [
      "features",
    ]);
    expect(adoptedFeatures.modeOverrides).toEqual(withOverrides.modeOverrides);

    const clearedFeatures = adoptRevisionParts(withOverrides, plainPocket, [
      "features",
    ]);
    expect(clearedFeatures.modeOverrides).toBeUndefined();

    const adoptedLinesOnly = adoptRevisionParts(withOverrides, plainPocket, [
      "lines",
    ]);
    expect(adoptedLinesOnly.modeOverrides).toEqual(withOverrides.modeOverrides);
  });

  it("exposes enabled Ante Bet modes in enabledModes, ModeSelector, and ModeInheritanceBar", async () => {
    const user = userEvent.setup();
    const ante = defaultAnteBetMode();
    const initial = decodeLinesDraft({
      ...structuredClone(pocketFreeSpins),
      wagerModes: [ante],
    });
    expect(enabledModes(initial).map((m) => m.id)).toEqual([
      "base",
      ante.id,
      "free-spins",
    ]);

    const { draft } = renderGameShell(initial);
    const modeSelect = screen.getByLabelText("Game mode");
    expect(within(modeSelect).getByText("Ante Bet")).toBeInTheDocument();

    await user.selectOptions(modeSelect, ante.id);
    expect(draft.mode.get()).toBe(ante.id);

    await user.click(screen.getByRole("button", { name: "Paytable" }));
    const bar = screen.getByRole("region", { name: "Ante Bet inheritance" });
    expect(bar).toHaveTextContent("Inherited from Base game");

    await user.click(within(bar).getByRole("button", { name: "Override" }));
    expect(bar).toHaveTextContent("Overridden in Ante Bet");
    expect(
      draft.revision.get().value.modeOverrides?.[ante.id]?.paytable,
    ).toBeDefined();

    // Revision adoption preserves wagerModes & wagerTargets
    const withWagerTargets = decodeLinesDraft({
      ...draft.revision.get().value,
      wagerTargets: { [ante.id]: initial.targets },
    });
    const plainPocket = decodeLinesDraft(structuredClone(pocketFreeSpins));
    const adopted = adoptRevisionParts(plainPocket, withWagerTargets, [
      "features",
      "targets",
    ]);
    expect(adopted.wagerModes).toEqual(withWagerTargets.wagerModes);
    expect(adopted.wagerTargets).toEqual(withWagerTargets.wagerTargets);
  });
});

it("describes the effective mode's paytable units in the header and inspector", async () => {
  const user = userEvent.setup();
  const { draft } = renderGameShell(orchardFreeSpins);
  const waysRule = solarWays.winRules?.rules.find(
    ({ kind }) => kind === "ways",
  );
  if (!waysRule) throw new Error("Expected the Solar 243 Ways rules");
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  expect(
    screen.getByText("Pays per line as a multiple of the base wager."),
  ).toBeVisible();
  act(() =>
    draft.edit("Override Free Spins win rules", (value) =>
      editModeSection(
        overrideSection(value, "free-spins", "winRules"),
        "free-spins",
        "winRules",
        (mode) => ({
          ...mode,
          winRules: {
            ...classicWinRules,
            rules: [
              ...classicWinRules.rules,
              { ...waysRule, symbols: ["cherry"] },
            ],
          },
        }),
      ),
    ),
  );
  await user.selectOptions(screen.getByLabelText("Game mode"), "free-spins");
  expect(
    screen.getByText("Pays as a multiple of the base wager."),
  ).toBeVisible();
  expect(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByText(
      "Pays as a multiple of the base wager",
    ),
  ).toBeVisible();
});
