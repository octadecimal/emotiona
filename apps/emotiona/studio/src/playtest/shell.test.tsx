import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import {
  decodeLinesDraft,
  linesMode,
  resizeDraftDimensions,
  type LinesDraft,
} from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import type {
  EditorProps,
  PlaytestWorkspaceProps,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../model/registry";
import { StudioShell } from "../studio/shell";
import type { StudioShellHandle } from "../studio/shell";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

function mockPhone(isPhone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: query === phoneMediaQuery ? isPhone : false,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => true,
    }),
  });
}

afterEach(() => {
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  Object.defineProperty(window, "scrollY", {
    value: 0,
    configurable: true,
    writable: true,
  });
  vi.restoreAllMocks();
});

const testSource: StudioSource = {
  id: "playtest-shell-source",
  name: "Orchard Free Spins",
  label: "Orchard Free Spins",
  kind: "template",
  input: () => 1,
};

function StatefulGameStage({ openPlaytest }: EditorProps<number>) {
  const [counter, setCounter] = useState(0);
  return (
    <div>
      <p data-testid="stage-counter">Stage clicks: {counter}</p>
      <button type="button" onClick={() => setCounter((n) => n + 1)}>
        Increment stage state
      </button>
      {openPlaytest && (
        <button
          type="button"
          onClick={() =>
            openPlaytest({ fromStage: "game", source: "natural-draft" })
          }
        >
          Stage Playtest shortcut
        </button>
      )}
    </div>
  );
}

function StubPlaytestWorkspace({
  returnStage,
  launchOptions,
  onClose,
}: PlaytestWorkspaceProps<number>) {
  const [n, increment] = useState(0);
  return (
    <section aria-label="Playtest stub workspace">
      <button type="button" onClick={() => increment(n + 1)}>
        Spins {n}
      </button>
      <p data-testid="playtest-return-stage">{returnStage ?? "none"}</p>
      <p data-testid="playtest-requested-source">
        {launchOptions?.source ?? "auto"}
      </p>
      <button type="button" onClick={onClose}>
        Close stub
      </button>
    </section>
  );
}

const playtestRegistry: StudioRegistry<number> = {
  capabilities: new Set(["test"]),
  decode: Number,
  modes: () => [],
  sources: [testSource],
  editors: {
    game: { requires: ["test"], View: StatefulGameStage },
    targets: { requires: ["test"], View: () => <div>Targets view</div> },
    optimize: { requires: ["test"], View: () => <div>Optimize view</div> },
    generate: { requires: ["test"], View: () => <div>Generate view</div> },
    analyze: { requires: ["test"], View: () => <div>Analyze view</div> },
    export: { requires: ["test"], View: () => <div>Export view</div> },
  },
  panels: {},
  playtest: StubPlaytestWorkspace,
};

function ExternallyStagedShell() {
  const [draft] = useState(() => createStudioDraft(1, Number, ""));
  const [stage, setStage] = useState<Stage>("targets");
  const shell = useRef<StudioShellHandle>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setStage("export");
          shell.current?.openPlaytest({ fromStage: "export", source: "final" });
        }}
      >
        Host opens Playtest
      </button>
      <button type="button" onClick={() => setStage("targets")}>
        Host opens Targets
      </button>
      <StudioShell
        ref={shell}
        available={[
          "game",
          "targets",
          "optimize",
          "generate",
          "analyze",
          "export",
        ]}
        draft={draft}
        registry={playtestRegistry}
        source={testSource}
        modes={[]}
        stage={stage}
        visible={true}
        onStage={setStage}
        exitButton={<button type="button">Home</button>}
      />
    </>
  );
}

describe("StudioShell Playtest workspace integration", () => {
  it("keeps Playtest open across a same-batch stage change and closes it when the host moves to another stage", () => {
    mockPhone(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    render(<ExternallyStagedShell />);
    expect(screen.getByText("Targets view")).toBeVisible();

    const openPlaytest = screen.getByRole("button", {
      name: "Host opens Playtest",
    });
    const openTargets = screen.getByRole("button", {
      name: "Host opens Targets",
    });
    for (let round = 0; round < 2; round += 1) {
      fireEvent.click(openPlaytest);
      expect(
        screen.getByRole("region", { name: "Playtest stub workspace" }),
      ).toBeVisible();
      expect(screen.getByTestId("playtest-return-stage")).toHaveTextContent(
        "export",
      );
      expect(screen.getByTestId("playtest-requested-source")).toHaveTextContent(
        "final",
      );

      fireEvent.click(openTargets);
      expect(
        screen.queryByRole("region", { name: "Playtest stub workspace" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("Targets view")).toBeVisible();
    }
  });

  it("keeps the rail and the same session when returning via a stage", () => {
    mockPhone(false);
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    render(<ExternallyStagedShell />);
    fireEvent.click(
      screen.getByRole("button", { name: "Host opens Playtest" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Spins 0" }));
    expect(
      screen.queryByRole("button", { name: /Back to Export/ }),
    ).not.toBeInTheDocument();
    const pill = document.querySelector<HTMLButtonElement>(
      'nav [data-tour="stage-targets"]',
    );
    expect(pill).toHaveTextContent("Targets");
    fireEvent.click(pill!);
    expect(
      screen.queryByRole("region", { name: "Playtest stub workspace" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Targets view")).toBeVisible();
    fireEvent.click(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Playtest",
      }),
    );
    expect(screen.getByRole("button", { name: "Spins 1" })).toBeVisible();
    expect(screen.getByTestId("playtest-return-stage")).toHaveTextContent(
      "targets",
    );
  });

  it("preserves 6-stage nav, keeps hidden <Activity> editor state, and restores scroll position on return", () => {
    mockPhone(false);
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => undefined);
    Object.defineProperty(window, "scrollY", {
      value: 340,
      configurable: true,
      writable: true,
    });

    const draft = createStudioDraft(1, Number, "");
    render(
      <StudioShell
        available={[
          "game",
          "targets",
          "optimize",
          "generate",
          "analyze",
          "export",
        ]}
        draft={draft}
        registry={playtestRegistry}
        source={testSource}
        modes={[]}
        stage="game"
        visible={true}
        onStage={vi.fn()}
        exitButton={<button type="button">Home</button>}
      />,
    );

    // 6-stage nav stays strictly 6 buttons
    const stageNav = screen.getByRole("navigation", { name: "Studio stages" });
    expect(within(stageNav).getAllByRole("button")).toHaveLength(6);

    // Mutate active stage local React state before opening Playtest
    fireEvent.click(
      screen.getByRole("button", { name: "Increment stage state" }),
    );
    expect(screen.getByTestId("stage-counter")).toHaveTextContent(
      "Stage clicks: 1",
    );

    // Open Playtest from header trigger
    fireEvent.click(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Playtest",
      }),
    );
    expect(
      screen.getByRole("region", { name: "Playtest stub workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("playtest-return-stage")).toHaveTextContent(
      "game",
    );
    expect(document.querySelector("main")).toHaveAttribute(
      "data-workspace",
      "playtest",
    );
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);

    // Return via the Game rail item
    fireEvent.click(screen.getByRole("button", { name: "Game" }));
    expect(
      screen.queryByRole("region", { name: "Playtest stub workspace" }),
    ).not.toBeInTheDocument();
    expect(document.querySelector("main")).not.toHaveAttribute(
      "data-workspace",
    );

    // Stage local React state survived inside <Activity mode="hidden"> AND scroll restored
    expect(screen.getByTestId("stage-counter")).toHaveTextContent(
      "Stage clicks: 1",
    );
    expect(scrollToSpy).toHaveBeenLastCalledWith(0, 340);
  });

  it("supports contextual stage openPlaytest(options) shortcut and preserves 6-tab phone toolbar", () => {
    mockPhone(true);
    const draft = createStudioDraft(1, Number, "");
    const onStage = vi.fn();

    render(
      <StudioShell
        available={[
          "game",
          "targets",
          "optimize",
          "generate",
          "analyze",
          "export",
        ]}
        draft={draft}
        registry={playtestRegistry}
        source={testSource}
        modes={[]}
        stage="game"
        visible={true}
        onStage={onStage}
        exitButton={<button type="button">Home</button>}
      />,
    );

    // 6-tab phone bottom toolbar preserved
    const bottomNav = screen.getByRole("navigation", { name: "Studio stages" });
    expect(within(bottomNav).getAllByRole("button")).toHaveLength(6);

    // Launch via contextual stage shortcut
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Stage Playtest shortcut" }),
      );
    });
    expect(screen.getByTestId("playtest-requested-source")).toHaveTextContent(
      "natural-draft",
    );
    // 6-tab bottom toolbar remains present on phone
    expect(
      within(
        screen.getByRole("navigation", { name: "Studio stages" }),
      ).getAllByRole("button"),
    ).toHaveLength(6);

    // Clicking another stage from bottom toolbar closes Playtest and switches stage
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));
    expect(onStage).toHaveBeenCalledWith("analyze");
    expect(
      screen.queryByRole("region", { name: "Playtest stub workspace" }),
    ).not.toBeInTheDocument();
  });

  it("displays dynamic grid dimensions and staggered active-cell indicator for screen readers", () => {
    mockPhone(false);
    const initial = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 6,
      rows: 4,
    });
    const draft = createStudioDraft(initial, decodeLinesDraft, linesMode.id);

    const linesRegistry: StudioRegistry<LinesDraft> = {
      capabilities: new Set(["test"]),
      decode: decodeLinesDraft,
      modes: () => [],
      sources: [testSource],
      editors: {
        game: { requires: ["test"], View: () => <div>Game view</div> },
        targets: { requires: ["test"], View: () => <div>Targets view</div> },
        optimize: { requires: ["test"], View: () => <div>Optimize view</div> },
        generate: { requires: ["test"], View: () => <div>Generate view</div> },
        analyze: { requires: ["test"], View: () => <div>Analyze view</div> },
        export: { requires: ["test"], View: () => <div>Export view</div> },
      },
      panels: {},
      playtest: () => (
        <section aria-label="Playtest stub workspace">Playtest</section>
      ),
    };

    render(
      <StudioShell
        available={[
          "game",
          "targets",
          "optimize",
          "generate",
          "analyze",
          "export",
        ]}
        draft={draft}
        registry={linesRegistry}
        source={testSource}
        modes={[]}
        stage="game"
        visible={true}
        onStage={vi.fn()}
        exitButton={<button type="button">Home</button>}
      />,
    );

    fireEvent.click(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Playtest",
      }),
    );
    const tag = document.querySelector(".studio-playtest-game-tag");
    expect(tag).toHaveTextContent("Orchard Free Spins · 6×4");

    // Staggered [3, 4, 5, 4, 3] layout adds active-cell count
    act(() => {
      draft.edit("Resize to staggered 5×5", (current) =>
        resizeDraftDimensions(
          current,
          { reels: 5, rows: 5 },
          { heights: [3, 4, 5, 4, 3], inactive: [] },
        ),
      );
    });
    expect(tag).toHaveTextContent("Orchard Free Spins · 5×5 · 19/25 active");

    // Returning to full rectangular 7×7 omits active-cell suffix
    act(() => {
      draft.edit("Resize to 7×7", (current) =>
        resizeDraftDimensions(current, { reels: 7, rows: 7 }),
      );
    });
    expect(tag).toHaveTextContent("Orchard Free Spins · 7×7");
  });
});
