import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitSession } from "../../fit/fit-session";
import { createStudioDraft, signal } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardFreeSpins } from "../../model/orchard-free-spins";
import { themePresets, withThemeKit } from "../../model/theme-kit";
import type {
  Stage,
  StageEvidence,
  StudioRegistry,
  StudioSource,
} from "../../model/registry";
import { defaultAnteBetMode } from "../../model/wager-modes";
import { fraction } from "../../round-contract/allocation-fraction";
import { createDraftRuns, DraftRunsProvider } from "../../runs/draft-runs";
import type * as Identity from "../../runs/draft-identity";
import type { RunDraftIdentity } from "../../runs/draft-identity";
import { useGenerationSelection } from "../../runs/selection";
import type { RunLink } from "../../runs/selection";
import { StudioSavedGameIdProvider } from "../../stage-kit/saved-game-id";
import { phoneMediaQuery } from "../../stage-kit/sticky-chrome";
import { StudioShell } from "../shell";

type Selection = NonNullable<ReturnType<typeof useGenerationSelection>>;

interface World {
  selection: unknown;
  /** Holds back every identity until released. */
  gate: Promise<unknown> | undefined;
  identityFails: boolean;
  /** Every draft whose identity was worked out, in order. */
  resolved: LinesDraft[];
  resolving: number;
}

const world = vi.hoisted((): World => ({
  selection: undefined,
  gate: undefined,
  identityFails: false,
  resolved: [],
  resolving: 0,
}));

vi.mock("../../runs/selection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../runs/selection")>();
  const { useStudioValue } = await import("../../model/draft");
  return {
    ...actual,
    useGenerationSelection: () =>
      useStudioValue(world.selection as ReturnType<typeof signal<Selection>>),
  };
});

vi.mock("../../runs/draft-identity", async (importOriginal) => {
  const actual = await importOriginal<typeof Identity>();
  return {
    ...actual,
    currentRunDraft: async (value: LinesDraft) => {
      world.resolved.push(value);
      world.resolving += 1;
      try {
        await world.gate;
        if (world.identityFails) throw new Error("unresolved");
        return await actual.currentRunDraft(value);
      } finally {
        world.resolving -= 1;
      }
    },
  };
});

const { currentRunDraft } = await vi.importActual<typeof Identity>(
  "../../runs/draft-identity",
);

const run = {
  id: "c".repeat(32),
  inputDigest: "1".repeat(64),
  resultDigest: "2".repeat(64),
};
const thisGame = "11111111-1111-4111-8111-111111111111";
const otherGame = "22222222-2222-4222-8222-222222222222";
const whole = {
  missingKeys: 0,
  shortfalls: [],
} as unknown as Selection["report"];
const starter = decodeLinesDraft(orchardFreeSpins);
const stages: readonly Stage[] = [
  "game",
  "targets",
  "optimize",
  "generate",
  "analyze",
  "export",
];
const source: StudioSource = {
  id: "marks",
  name: "Marks",
  label: "Start marks",
  kind: "custom",
  input: () => starter,
};
const valid: StageEvidence = { done: true, detail: "Done: the game is valid" };
const adds: StageEvidence = {
  done: true,
  detail: "Done: the payout mix adds up",
};

function selection(changes: Partial<Selection> = {}): Selection {
  return {
    owner: "owner",
    storage: "persistent",
    current: null,
    report: null,
    frozen: null,
    settled: true,
    saved: [],
    select: () => undefined,
    remember: () => undefined,
    ...changes,
  };
}

function withResult(
  frozen: RunDraftIdentity | null | undefined,
  runLink: RunLink = { gameId: thisGame },
  report: unknown = whole,
) {
  return selection({
    current: run,
    report: report as Selection["report"],
    frozen,
    runLink,
  });
}

function open({
  stage = "game",
  value = starter,
  evidence = { game: () => valid, targets: () => adds },
  sandbox = false,
  gameId = thisGame,
  runs = createDraftRuns(),
  exitButton,
}: {
  stage?: Stage;
  value?: LinesDraft;
  evidence?: Partial<Record<Stage, () => StageEvidence>>;
  sandbox?: boolean;
  gameId?: string | undefined;
  runs?: ReturnType<typeof createDraftRuns>;
  exitButton?: ReactNode;
} = {}) {
  const draft = createStudioDraft(value, decodeLinesDraft, "base");
  const commits = vi.fn();
  const shellRender = vi.fn(() => 0);
  const locked = {
    items: [
      { id: "Results", label: "Results", requiresResult: true },
      { id: "Open", label: "Open to all" },
    ],
    defaultUnlockedId: "Open",
    navLabel: "Views",
    read: () => signal("Open"),
    select: () => undefined,
  };
  const registry: StudioRegistry<LinesDraft> = {
    capabilities: new Set(),
    decode: (input) => input as LinesDraft,
    modes: () => [],
    sources: [source],
    issueCount: shellRender,
    panels: { issues: () => null },
    editors: Object.fromEntries(
      stages.map((id) => [
        id,
        {
          requires: [],
          View: () => null,
          ...(evidence[id] && { evidence: evidence[id] }),
          ...((id === "analyze" || id === "export") && { sections: locked }),
        },
      ]),
    ),
  };
  const at = (next: Stage) => (
    <Profiler id="shell" onRender={commits}>
      <DraftRunsProvider value={runs}>
        <StudioSavedGameIdProvider gameId={gameId}>
          <StudioShell
            available={stages}
            draft={draft}
            registry={registry}
            source={source}
            stage={next}
            sandbox={sandbox}
            exitButton={exitButton}
            visible
            onStage={goTo}
          />
        </StudioSavedGameIdProvider>
      </DraftRunsProvider>
    </Profiler>
  );
  const view = render(at(stage));
  function goTo(next: Stage) {
    view.rerender(at(next));
  }
  return { draft, goTo, shellRender, commits, runs, view };
}

const button = (name: string) =>
  within(screen.getByRole("navigation", { name: "Studio stages" })).getByRole(
    "button",
    { name },
  );

const drawings: Record<string, string> = {
  "M5 12.5l4.5 4.5L19 7.5": "tick",
  "M6 12h12": "dash",
  "M8 11V8a4 4 0 0 1 8 0v3": "lock",
};

/** What the open rail shows and says for one stage. */
function mark(name: string) {
  const element = button(name);
  const badge = element.querySelector(".studio-shell-stage-badge")!;
  const path = badge.querySelector("path")?.getAttribute("d");
  const note = element.querySelector(".studio-shell-stage-meta");
  if (note) expect(note).toHaveAttribute("aria-hidden", "true");
  return {
    badge: path ? drawings[path] : badge.textContent,
    note: note?.textContent ?? "",
    amber: note?.classList.contains("is-attention") ?? false,
    says: element.getAttribute("aria-description") ?? "",
  };
}

const shown = (badge: string, note: string, says: string, amber = false) => ({
  badge,
  note,
  says,
  amber,
});
const tick = (says: string) => shown("tick", "", says);
const optional = {
  early: shown("3", "optional", "Optional"),
  none: shown(
    "dash",
    "optional",
    "Optional: no candidate applied in this session",
  ),
  changed: shown(
    "dash",
    "optional",
    "Optional: changed after a candidate was applied",
  ),
  checking: shown("dash", "optional", "Optional"),
};
const applied = tick("Done: candidate applied");
const checking = shown("4", "", "Checking the result");
const matches = tick("Done: the result matches this game");
const earlier = shown(
  "4",
  "earlier version",
  "Not done: the game, targets or wager changed after this result",
);
const unconfirmed = shown(
  "4",
  "not confirmed",
  "Not done: Studio could not confirm this result for this game",
);

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Outlasts the pause before a draft is identified, then its identity. */
const flush = () =>
  act(async () => {
    await wait(110);
    while (world.resolving) await wait(0);
    await wait(0);
  });

const store = () => world.selection as ReturnType<typeof signal<Selection>>;
const pick = (next: Selection) => act(() => store().set(next));

function closeGate() {
  let release = () => undefined as void;
  world.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    release();
    world.gate = undefined;
    await flush();
  };
}

function recolor(value: LinesDraft, accentColor: string): LinesDraft {
  const { palette, ...kit } = themePresets["studio-slate"];
  return withThemeKit(value, { ...kit, palette: { ...palette, accentColor } });
}

function renameSymbol(value: LinesDraft, name: string): LinesDraft {
  const [first, ...rest] = value.symbols;
  if (!first) throw new Error("The starter has symbols.");
  return { ...value, symbols: [{ ...first, name }, ...rest] };
}

/** A different game, as an edit to its first award would leave. */
function reprice(value: LinesDraft): LinesDraft {
  const [first, ...rest] = value.awards;
  if (!first) throw new Error("The starter has awards.");
  const multiplier = String(Number(first.multiplier) + 1);
  return { ...value, awards: [{ ...first, multiplier }, ...rest] };
}

function targetFeatures(value: LinesDraft, bonus: bigint): LinesDraft {
  return {
    ...value,
    targets: {
      ...value.targets,
      roundTargets: [
        {
          label: "Features",
          constraints: [
            { metric: "bonus", relation: "=", value: fraction(bonus, 100n) },
          ],
        },
      ],
    },
  };
}

/** What a real Apply does: record the draft it made, in one history step. */
function apply(
  draft: ReturnType<typeof open>["draft"],
  change: (value: LinesDraft) => LinesDraft,
) {
  act(() => {
    draft.edit("Apply candidate fit", change);
    const session = fitSession(draft);
    session.appliedDrafts.set([
      ...session.appliedDrafts.get(),
      draft.revision.get().value,
    ]);
  });
}

beforeEach(() => {
  world.selection = signal(selection());
  world.gate = undefined;
  world.identityFails = false;
  world.resolved = [];
  localStorage.clear();
});

afterEach(() => vi.unstubAllGlobals());

describe("Game and Targets", () => {
  it("shows plain numbers and locks in a new game", () => {
    open();
    expect(mark("Game")).toEqual(shown("1", "", ""));
    expect(mark("Targets")).toEqual(shown("2", "", ""));
    expect(mark("Optimize")).toEqual(optional.early);
    expect(mark("Generate")).toEqual(shown("4", "", ""));
    for (const name of ["Analyze", "Export"]) {
      expect(mark(name)).toEqual(shown("lock", "", ""));
      expect(button(name)).toHaveAccessibleDescription(
        "Generate or select a result first",
      );
    }
  });

  it("ticks untouched defaults once a direct link has passed them", () => {
    open({ stage: "generate" });
    expect(mark("Game")).toEqual(tick("Done: the game is valid"));
    expect(mark("Targets")).toEqual(tick("Done: the payout mix adds up"));
    expect(mark("Optimize")).toEqual(optional.none);
    expect(mark("Generate")).toEqual(shown("4", "", ""));
  });

  it("does not count opening a stage as passing it", () => {
    const { goTo } = open({ stage: "targets" });
    expect(mark("Game").badge).toBe("tick");
    goTo("game");
    expect(mark("Targets")).toEqual(shown("2", "", ""));
  });

  it("keeps a stage passed after going back", () => {
    const { goTo } = open({ stage: "optimize" });
    goTo("game");
    expect(mark("Targets").badge).toBe("tick");
  });

  it.each([
    "the feature target is above the overall RTP",
    "the feature target has no feature",
    "this wager has no valid targets",
    "the payout mix does not add up",
  ])("says why Targets is not done: %s", (why) => {
    const detail = `Not done: ${why}`;
    const problem: StageEvidence = {
      done: false,
      note: "needs attention",
      tone: "attention",
      detail,
    };
    const { goTo } = open({
      stage: "game",
      evidence: { game: () => valid, targets: () => problem },
    });
    expect(mark("Targets")).toEqual(shown("2", "", ""));
    goTo("generate");
    expect(mark("Targets")).toEqual(
      shown("2", "needs attention", detail, true),
    );
  });

  it("never ticks a stage without evidence, or for an issue count", () => {
    open({ stage: "generate", evidence: {} });
    expect(mark("Game")).toEqual(shown("1", "", ""));
    expect(mark("Targets")).toEqual(shown("2", "", ""));
  });
});

describe("an unapplied edit", () => {
  const unapplied = (badge: string) =>
    shown(badge, "unapplied edit", "Not done: unapplied edit", true);

  it("takes only its own stage's tick, until Discard", async () => {
    const frozen = await currentRunDraft(starter);
    store().set(withResult(frozen));
    const { draft } = open({ stage: "analyze" });
    await flush();
    act(() => draft.setPending(true, "game"));
    expect(mark("Game")).toEqual(unapplied("1"));
    expect(mark("Targets").badge).toBe("tick");
    expect(mark("Generate")).toEqual(matches);
    act(() => draft.discardPending());
    expect(mark("Game")).toEqual(tick("Done: the game is valid"));
  });

  it("returns on Apply only while the evidence holds", () => {
    let evidence = adds;
    const { draft } = open({
      stage: "generate",
      evidence: { targets: () => evidence },
    });
    act(() => draft.setPending(true, "targets"));
    expect(mark("Targets")).toEqual(unapplied("2"));
    evidence = {
      done: false,
      note: "needs attention",
      detail: "Not done: the payout mix does not add up",
    };
    act(() => {
      draft.setPending(false);
      draft.edit("Edit mix", reprice);
    });
    expect(mark("Targets").note).toBe("needs attention");
  });

  it("shows on a stage nobody has passed, and not while it is open", () => {
    const { draft, goTo } = open();
    act(() => draft.setPending(true, "targets"));
    expect(mark("Targets")).toEqual(unapplied("2"));
    goTo("targets");
    expect(mark("Targets")).toEqual(shown("2", "", ""));
  });
});

describe("Optimize", () => {
  it("ticks an Apply, and follows Undo and Redo", async () => {
    const { draft } = open({ stage: "generate" });
    const release = closeGate();
    apply(draft, reprice);
    expect(mark("Optimize")).toEqual(optional.checking);
    await release();
    expect(mark("Optimize")).toEqual(applied);
    act(() => draft.undo());
    expect(mark("Optimize")).toEqual(optional.none);
    // The same draft comes back, so nothing has to be checked again.
    closeGate();
    act(() => draft.redo());
    expect(mark("Optimize")).toEqual(applied);
  });

  it("ticks before the stage is passed, and says only Optional until then", async () => {
    const { draft } = open();
    apply(draft, reprice);
    expect(mark("Optimize")).toEqual(optional.early);
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    act(() => draft.edit("Edit mix", reprice));
    await flush();
    expect(mark("Optimize")).toEqual(optional.early);
  });

  it("accepts any draft one of two Applies produced", async () => {
    const { draft } = open({ stage: "generate" });
    apply(draft, reprice);
    apply(draft, (value) => reprice(value));
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    act(() => draft.undo());
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    act(() => draft.undo());
    expect(mark("Optimize")).toEqual(optional.none);
  });

  it("loses the tick for a wager change and regains it on the way back", async () => {
    const ante = defaultAnteBetMode();
    const wagers = decodeLinesDraft({ ...starter, wagerModes: [ante] });
    const { draft } = open({ stage: "generate", value: wagers });
    apply(draft, reprice);
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    act(() =>
      draft.edit("Choose wager", (value) => ({
        ...value,
        activeWagerModeId: ante.id,
      })),
    );
    await flush();
    expect(mark("Optimize")).toEqual(optional.changed);
    act(() =>
      draft.edit("Choose wager", ({ activeWagerModeId, ...value }) => {
        expect(activeWagerModeId).toBe(ante.id);
        return value;
      }),
    );
    await flush();
    expect(mark("Optimize")).toEqual(applied);
  });

  it("keeps the tick through a theme edit and drops it for a feature target", async () => {
    const { draft } = open({ stage: "generate" });
    apply(draft, (value) => targetFeatures(value, 40n));
    act(() => draft.edit("Theme", (value) => recolor(value, "#123456")));
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    act(() =>
      draft.edit("Feature target", (value) => targetFeatures(value, 30n)),
    );
    await flush();
    expect(mark("Optimize")).toEqual(optional.changed);
  });

  it("says Optional when the current draft can't be resolved", async () => {
    world.identityFails = true;
    const { draft } = open({ stage: "generate" });
    apply(draft, reprice);
    await flush();
    expect(mark("Optimize")).toEqual(optional.checking);
  });
});

describe("Generate", () => {
  it("ticks a matching result, which passes the stages before it for good", async () => {
    const frozen = await currentRunDraft(starter);
    // An equal draft that no earlier test has resolved.
    const value = { ...starter };
    store().set(withResult(frozen));
    const release = closeGate();
    const { draft } = open({ value });
    expect(mark("Generate")).toEqual(checking);
    expect(mark("Targets")).toEqual(shown("2", "", ""));
    await release();
    expect(mark("Generate")).toEqual(matches);
    expect(mark("Targets")).toEqual(tick("Done: the payout mix adds up"));
    expect(mark("Optimize")).toEqual(optional.none);
    act(() => draft.edit("Edit mix", reprice));
    expect(mark("Generate")).toEqual(checking);
    expect(mark("Targets").badge).toBe("tick");
    await flush();
    expect(mark("Generate")).toEqual(earlier);
    act(() => draft.undo());
    expect(mark("Generate")).toEqual(matches);
  });

  it("checks while the selection, run, link or report is unresolved", async () => {
    const frozen = await currentRunDraft(starter);
    store().set(selection({ settled: false }));
    open({ stage: "analyze" });
    await flush();
    for (const unresolved of [
      selection({ settled: false }),
      withResult(undefined),
      withResult(frozen, "loading"),
      withResult(frozen, undefined, null),
    ]) {
      pick(unresolved);
      await flush();
      expect(mark("Generate")).toEqual(checking);
    }
    pick(selection());
    expect(mark("Generate")).toEqual(shown("4", "", ""));
  });

  it("names a result that isn't this game's", async () => {
    const frozen = await currentRunDraft(starter);
    open({ stage: "analyze" });
    pick(withResult(frozen, { gameId: otherGame }));
    await flush();
    expect(mark("Generate")).toEqual(
      shown("4", "other game", "Not done: this result belongs to another game"),
    );
    pick(withResult(frozen, { gameId: null }));
    expect(mark("Generate")).toEqual(
      shown(
        "4",
        "account run",
        "Not done: this result is not linked to this game",
      ),
    );
  });

  it("says a result is not confirmed when its link, plan or draft is unknown", async () => {
    const frozen = await currentRunDraft(starter);
    open({ stage: "analyze" });
    for (const unknown of [
      withResult(frozen, "unknown"),
      withResult({ ...frozen, payoutPlan: null }),
      withResult(null),
    ]) {
      pick(unknown);
      await flush();
      expect(mark("Generate")).toEqual(unconfirmed);
    }
    pick(withResult({ ...frozen, payoutPlan: "[]" }));
    expect(mark("Generate")).toEqual(earlier);
    // A known difference outranks an unknown link.
    pick(withResult({ ...frozen, mathHash: "f".repeat(64) }, "unknown"));
    expect(mark("Generate")).toEqual(earlier);
  });

  it("is not confirmed when the current draft can't be resolved", async () => {
    const frozen = await currentRunDraft(starter);
    world.identityFails = true;
    store().set(withResult(frozen));
    open({ stage: "analyze", value: { ...starter } });
    expect(mark("Generate")).toEqual(checking);
    await flush();
    expect(mark("Generate")).toEqual(unconfirmed);
  });

  it.each([
    { missingKeys: 1, shortfalls: [] },
    { missingKeys: 0, shortfalls: [{}] },
  ])("says a matching result has a shortfall: %o", async (gaps) => {
    const frozen = await currentRunDraft(starter);
    store().set(withResult(frozen, { gameId: thisGame }, gaps));
    open({ stage: "analyze" });
    await flush();
    expect(mark("Generate")).toEqual(
      shown("4", "shortfall", "Not done: this result has a shortfall", true),
    );
  });

  it("belongs to an unsaved draft that made it, and to a tour's sandbox", async () => {
    const frozen = await currentRunDraft(starter);
    const runs = createDraftRuns();
    await runs.track(run.id, () => Promise.resolve());
    store().set(withResult(frozen, "unknown"));
    const { view } = open({ stage: "analyze", gameId: undefined, runs });
    await flush();
    expect(mark("Generate")).toEqual(matches);
    view.unmount();
    open({ stage: "analyze", gameId: undefined, sandbox: true });
    await flush();
    expect(mark("Generate")).toEqual(matches);
  });

  it("loses its tick once this game is deleted in another tab", async () => {
    const frozen = await currentRunDraft(starter);
    const runs = createDraftRuns();
    await runs.track(run.id, () => Promise.resolve());
    store().set(withResult(frozen, "unknown"));
    open({ stage: "analyze", runs });
    await flush();
    await act(async () => {
      runs.claim("owner", thisGame, () =>
        Promise.resolve(new Map([[run.id, "linked" as const]])),
      );
      await Promise.resolve();
    });
    expect(mark("Generate")).toEqual(matches);
    act(() => runs.gameDeleted(thisGame));
    expect(mark("Generate")).toEqual(unconfirmed);
  });

  it("keeps its tick when the server links the run, before history has it", async () => {
    const frozen = await currentRunDraft(starter);
    const runs = createDraftRuns();
    await runs.track(run.id, () => Promise.resolve());
    store().set(withResult(frozen, "unknown"));
    open({ stage: "analyze", runs });
    await flush();
    await act(async () => {
      runs.claim("owner", thisGame, () =>
        Promise.resolve(new Map([[run.id, "linked" as const]])),
      );
      await Promise.resolve();
    });
    expect(mark("Generate")).toEqual(matches);
  });
});

describe("while a control is dragged or typed in", () => {
  /** An applied candidate whose result matches, so both stages have ticks. */
  async function openTicked() {
    const view = open({ stage: "analyze" });
    apply(view.draft, reprice);
    const frozen = await currentRunDraft(view.draft.revision.get().value);
    pick(withResult(frozen));
    await flush();
    expect(mark("Optimize")).toEqual(applied);
    expect(mark("Generate")).toEqual(matches);
    world.resolved = [];
    return view;
  }

  it.each([
    ["theme color", recolor, ["#111111", "#222222", "#333333"]],
    ["symbol name", renameSymbol, ["R", "Ru", "Ruby"]],
  ] as const)(
    "never loses a tick to a %s, and identifies nothing",
    async (_label, change, frames) => {
      const { draft } = await openTicked();
      const edit = draft.beginEdit("Drag");
      for (const frame of frames) {
        act(() => edit.update((value) => change(value, frame)));
        expect(mark("Optimize")).toEqual(applied);
        expect(mark("Generate")).toEqual(matches);
      }
      act(() => edit.commit());
      await flush();
      expect(mark("Optimize")).toEqual(applied);
      expect(mark("Generate")).toEqual(matches);
      expect(world.resolved).toEqual([]);
    },
  );

  it("loses both ticks on the first math change, and identifies only the last", async () => {
    const { draft } = await openTicked();
    const edit = draft.beginEdit("Drag");
    for (let frame = 0; frame < 4; frame += 1) {
      act(() => edit.update(reprice));
      expect(mark("Optimize")).toEqual(optional.checking);
      expect(mark("Generate")).toEqual(checking);
    }
    act(() => edit.commit());
    await flush();
    expect(mark("Optimize")).toEqual(optional.changed);
    expect(mark("Generate")).toEqual(earlier);
    expect(world.resolved).toEqual([draft.revision.get().value]);
    act(() => draft.undo());
    expect(mark("Optimize")).toEqual(applied);
    expect(mark("Generate")).toEqual(matches);
  });

  it("never ticks a math change from the identity of the draft before it", async () => {
    const frozen = await currentRunDraft(starter);
    store().set(withResult(frozen));
    const release = closeGate();
    const { draft } = open({ stage: "analyze", value: { ...starter } });
    await act(() => wait(110));
    expect(world.resolved).toHaveLength(1);
    act(() => draft.edit("Edit mix", reprice));
    await release();
    expect(world.resolved).toHaveLength(2);
    expect(mark("Generate")).toEqual(earlier);
  });

  it("leaves another open draft's shell alone", async () => {
    const frozen = await currentRunDraft(starter);
    const { view, commits } = open({ stage: "analyze" });
    view.container.remove();
    const other = open({ stage: "analyze" });
    pick(withResult(frozen));
    await flush();
    commits.mockClear();
    other.commits.mockClear();
    act(() => other.draft.edit("Edit mix", reprice));
    await flush();
    expect(mark("Generate")).toEqual(earlier);
    expect(other.commits).toHaveBeenCalled();
    expect(commits).not.toHaveBeenCalled();
  });
});

describe("showing marks", () => {
  it("drops the open stage's note and text, except optional and a lock", async () => {
    const frozen = await currentRunDraft(starter);
    store().set(withResult(frozen, { gameId: otherGame }));
    const { goTo } = open({ stage: "export" });
    await flush();
    for (const [index, name] of [
      "Game",
      "Targets",
      "Optimize",
      "Generate",
      "Analyze",
      "Export",
    ].entries()) {
      goTo(stages[index]!);
      expect(mark(name)).toEqual(
        name === "Optimize" ? optional.early : shown(`${index + 1}`, "", ""),
      );
    }
    pick(selection());
    goTo("analyze");
    expect(mark("Analyze")).toEqual(shown("5", "", ""));
    expect(button("Analyze")).toHaveAccessibleDescription(
      "Generate or select a result first",
    );
  });

  it("shows the text on keyboard focus and hover with the rail open", async () => {
    const user = userEvent.setup();
    open({ stage: "generate" });
    while (document.activeElement !== button("Game")) await user.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      /^Done: the game is valid$/u,
    );
    await user.hover(button("Optimize"));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      /^Optional: no candidate applied in this session$/u,
    );
    await user.hover(button("Generate"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("adds the name and keys with the rail collapsed", async () => {
    const user = userEvent.setup();
    open({ stage: "targets" });
    await user.click(screen.getByRole("button", { name: "Collapse rail" }));
    for (const [name, text] of [
      ["Game", "GameDone: the game is validG1"],
      ["Targets", "TargetscurrentG2"],
      ["Optimize", "OptimizeOptionalG3"],
      ["Generate", "GeneratereadyG4"],
      ["Analyze", "AnalyzeGenerate or select a result firstG5"],
    ] as const) {
      await user.hover(button(name));
      expect(screen.getByRole("tooltip").textContent).toBe(text);
    }
    expect(button("Game")).toHaveAccessibleDescription(
      "Done: the game is valid",
    );
  });

  it("gives phones the badge and the description, and no note", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      media: query,
      matches: query === phoneMediaQuery,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
    open({ stage: "generate" });
    const badge = (name: string) =>
      button(name).querySelector(".studio-shell-bnav-mark");
    expect(badge("Game")).toHaveClass("is-done");
    expect(badge("Optimize")).toHaveClass("is-dash");
    expect(badge("Generate")).toBeNull();
    expect(badge("Analyze")).toBeNull();
    expect(button("Optimize")).toHaveAccessibleDescription(
      "Optional: no candidate applied in this session",
    );
    expect(button("Optimize")).not.toHaveTextContent("optional");
    expect(button("Analyze")).toHaveAccessibleDescription(
      "Generate or select a result first",
    );
  });

  it("renders only the rail when a comparison resolves", async () => {
    const frozen = await currentRunDraft(starter);
    store().set(withResult(frozen));
    const release = closeGate();
    const { shellRender } = open({ stage: "analyze", value: { ...starter } });
    expect(mark("Generate")).toEqual(checking);
    const before = shellRender.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    await release();
    expect(mark("Generate")).toEqual(matches);
    expect(shellRender).toHaveBeenCalledTimes(before);
  });
});
