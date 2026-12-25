import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";
import { useEffect, useState } from "react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorProps, StudioRegistry } from "../model/registry";
import { AccountTopBar } from "./account-top-bar";
import type { AccountGameContext } from "./account-top-bar";
import { StudioHost } from "./host";
import type { PreviewPersistence } from "./host";
import { onDemand } from "./on-demand";

vi.mock("../tour/controller", () => ({
  TourController: ({ onEnd }: { onEnd: () => void }) => (
    <button type="button" onClick={onEnd}>
      Finish tour
    </button>
  ),
}));

interface Draft {
  readonly name: string;
}
type Stage = ComponentType<EditorProps<Draft>>;

const failure = "This part of Studio couldn't load.";
const missing = () => Promise.reject<Stage>(new TypeError("404"));
const Optimize: Stage = () => <p>Optimize body</p>;

function Game({ draft }: EditorProps<Draft>) {
  return (
    <>
      <input aria-label="Scratch" />
      <button
        type="button"
        onClick={() => draft.edit("Rename", () => ({ name: "Renamed" }))}
      >
        Edit draft
      </button>
      <button type="button" onClick={() => draft.setPending(true, "game")}>
        Leave an edit unapplied
      </button>
    </>
  );
}

/** Spins on Space anywhere in the window, as the real Playtest does. */
function Playtest() {
  const [spins, setSpins] = useState(0);
  useEffect(() => {
    const spin = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpins((count) => count + 1);
    };
    window.addEventListener("keydown", spin);
    return () => window.removeEventListener("keydown", spin);
  }, []);
  return <p>{spins} spin</p>;
}
const pressSpace = () => fireEvent.keyDown(window, { code: "Space" });

/** Runs `change`, then lets the promises it settles reach React. */
const settle = (change: () => void) =>
  act(() => {
    change();
    return Promise.resolve();
  });

/** A load that the test finishes by hand. */
function deferred() {
  let finish: (view: Stage) => void;
  let fail: (error: Error) => void;
  const importView = vi.fn(
    () =>
      new Promise<Stage>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  return {
    importView,
    finish: () => settle(() => finish(Optimize)),
    fail: () => settle(() => fail(new TypeError("404"))),
  };
}

function makeRegistry(
  importOptimize: () => Promise<Stage>,
  extra: Partial<StudioRegistry<Draft>> = {},
): StudioRegistry<Draft> {
  const source = {
    id: "test",
    name: "Test game",
    label: "Start test",
    kind: "template" as const,
    input: () => ({ name: "Test" }),
  };
  return {
    capabilities: new Set(),
    decode: (input) => input as Draft,
    modes: () => [],
    contextualHelp: true,
    sources: [source],
    tourSource: { ...source, id: "tour", name: "Tour game" },
    editors: {
      game: { requires: [], View: Game },
      optimize: { requires: [], View: onDemand(importOptimize) },
    },
    panels: {},
    ...extra,
  };
}

const user = userEvent.setup();
const openTest = () =>
  user.click(screen.getByRole("button", { name: "Start test" }));
const openOptimize = () =>
  user.click(screen.getByRole("button", { name: "Optimize" }));
async function startTourFromTour() {
  await user.click(screen.getByRole("button", { name: "Tour" }));
  await user.click(
    within(screen.getByRole("dialog", { name: "Tour" })).getByRole("button", {
      name: /^Start live tour/u,
    }),
  );
}
function unloadIsStopped() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
  localStorage.clear();
  // No idle time, unless a test asks for it.
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("stages that load on demand", () => {
  it("keeps the shell, the Save control and the draft when one fails, and recovers with Try again", async () => {
    const importView = vi
      .fn<() => Promise<Stage>>()
      .mockImplementation(missing);
    render(<StudioHost registry={makeRegistry(importView)} viewer="failure" />);
    await openTest();
    await user.type(screen.getByLabelText("Scratch"), "keep me");
    await user.click(screen.getByRole("button", { name: "Edit draft" }));

    await openOptimize();
    expect(await screen.findByText(new RegExp(failure, "u"))).toHaveTextContent(
      `${failure} Save your game, then reload.`,
    );
    expect(screen.getByRole("heading", { name: "Optimize" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Test game" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled();
    expect(unloadIsStopped()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Game" }));
    expect(screen.getByLabelText("Scratch")).toHaveValue("keep me");

    await openOptimize();
    importView.mockImplementation(() => Promise.resolve(Optimize));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Optimize body")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Optimize" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Undo" }));
  });

  it("keeps heading focus while a slow stage loads and after it arrives", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="slow" />,
    );
    await openTest();
    await openOptimize();
    const heading = screen.getByRole("heading", { name: "Optimize" });
    expect(heading).toHaveFocus();
    expect(screen.getByText("Loading Optimize…")).toHaveAttribute(
      "role",
      "status",
    );
    await load.finish();
    expect(await screen.findByText("Optimize body")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Optimize" })).toBe(heading);
    expect(heading).toHaveFocus();
  });

  it.each([
    ["pointer", (button: HTMLElement) => fireEvent.pointerEnter(button)],
    ["keyboard focus", (button: HTMLElement) => act(() => button.focus())],
  ])(
    "preloads on %s, and a silent failure doesn't break the visit",
    async (_name, reach) => {
      const importView = vi
        .fn<() => Promise<Stage>>()
        .mockImplementationOnce(missing)
        .mockResolvedValue(Optimize);
      render(
        <StudioHost registry={makeRegistry(importView)} viewer="preload" />,
      );
      await openTest();
      expect(importView).not.toHaveBeenCalled();
      reach(screen.getByRole("button", { name: "Optimize" }));
      expect(importView).toHaveBeenCalledOnce();
      await settle(() => {});
      expect(screen.queryByRole("alert")).toBeNull();

      await openOptimize();
      expect(await screen.findByText("Optimize body")).toBeVisible();
    },
  );

  it("preloads the stages when the browser is idle, but only once a draft is open", async () => {
    vi.stubGlobal("requestIdleCallback", (callback: () => void) =>
      setTimeout(callback),
    );
    const importView = vi.fn(() => Promise.resolve(Optimize));
    render(<StudioHost registry={makeRegistry(importView)} viewer="idle" />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(importView).not.toHaveBeenCalled();
    await openTest();
    await waitFor(() => expect(importView).toHaveBeenCalledOnce());
  });

  it("keeps the way back and the unsaved-work warning when Playtest fails", async () => {
    const registry = makeRegistry(() => Promise.resolve(Optimize), {
      playtest: onDemand(() => Promise.reject(new TypeError("404"))),
    });
    render(<StudioHost registry={registry} viewer="playtest" />);
    await openTest();
    expect(unloadIsStopped()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Edit draft" }));
    const playtest = within(screen.getByRole("banner")).getByRole("button", {
      name: "Playtest",
    });
    await user.click(playtest);
    expect(await screen.findByText(new RegExp(failure, "u"))).toBeVisible();
    expect(unloadIsStopped()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(playtest).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Edit draft" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });
});

describe("a tour that loads on demand", () => {
  const tourStarted = () =>
    screen.queryByRole("button", { name: "Finish tour" }) !== null;

  it("stays on the open game while it loads, then returns focus and scroll to where it started", async () => {
    const load = deferred();
    const scrollTo = vi.spyOn(window, "scrollTo");
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="tour" />,
    );
    await openTest();
    vi.stubGlobal("scrollY", 120);
    await startTourFromTour();
    const help = screen.getByRole("button", { name: "Tour" });
    expect(help).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Loading the tour…")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByLabelText("Scratch")).toBeVisible();
    expect(tourStarted()).toBe(false);

    vi.stubGlobal("scrollY", 0);
    await load.finish();
    await user.click(
      await screen.findByRole("button", { name: "Finish tour" }),
    );
    expect(screen.getByRole("button", { name: "Tour" })).toHaveFocus();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 120);
  });

  it("uses the tour logo to return to Welcome through the personal draft guard", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="tour" />,
    );
    await openTest();
    await user.click(screen.getByRole("button", { name: "Edit draft" }));
    await startTourFromTour();
    await load.finish();
    await screen.findByRole("button", { name: "Finish tour" });

    await user.click(
      screen.getByRole("button", { name: "Emotiona Studio home" }),
    );
    expect(
      await screen.findByRole("alertdialog", {
        name: "Discard session-only changes?",
      }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Discard and return" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Your games" }),
    ).toBeVisible();
  });

  function WithAccountPage({
    registry,
    phone,
  }: {
    registry: StudioRegistry<Draft>;
    phone: boolean;
  }) {
    const [covered, setCovered] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setCovered(true)}>
          Open account
        </button>
        <StudioHost
          registry={registry}
          viewer="account-tour"
          covered={covered}
          {...(covered && {
            renderCovered: (game?: AccountGameContext) => (
              <AccountTopBar
                game={game}
                account={{
                  username: "test",
                  role: "member" as const,
                  onOpenAccount: () => undefined,
                  onSignOut: () => undefined,
                }}
                phone={phone}
                releaseVersion={null}
                onRequestSignOut={() => undefined}
                onBack={() => setCovered(false)}
                onGoToWelcome={() => undefined}
              />
            ),
          })}
        />
      </>
    );
  }

  it.each([
    { place: "a game", phone: false },
    { place: "Home", phone: false },
    { place: "a game", phone: true },
  ])(
    "puts focus back in Studio when a tour started from an account page ends (%o)",
    async ({ place, phone }) => {
      if (phone)
        vi.stubGlobal("matchMedia", (query: string) => ({
          matches: query === phoneMediaQuery,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }));
      const load = deferred();
      render(
        <WithAccountPage
          registry={makeRegistry(load.importView)}
          phone={phone}
        />,
      );
      if (place === "a game") await openTest();
      await user.click(screen.getByRole("button", { name: "Open account" }));
      await user.click(screen.getAllByRole("button", { name: "Tour" }).at(-1)!);
      await user.click(
        within(screen.getByRole("dialog", { name: "Tour" })).getByRole(
          "button",
          { name: /^Start live tour/u },
        ),
      );
      await load.finish();
      await user.click(
        await screen.findByRole("button", { name: "Finish tour" }),
      );
      expect(
        place === "Home"
          ? screen.getByRole("heading", { name: "Your games" })
          : screen.getByRole("button", { name: phone ? "More" : "Tour" }),
      ).toHaveFocus();
    },
  );

  it("closes an open menu when the tour starts", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="menu" />,
    );
    await openTest();
    await startTourFromTour();
    await user.click(screen.getByRole("button", { name: "Test game" }));
    expect(screen.getByRole("dialog", { name: "Game menu" })).toBeVisible();
    await load.finish();
    await screen.findByRole("button", { name: "Finish tour" });
    expect(screen.queryByRole("dialog", { name: "Game menu" })).toBeNull();
  });

  it("shows an alert on the open game when it fails", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="failed" />,
    );
    await openTest();
    await startTourFromTour();
    await load.fail();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The tour couldn't load. Save your game, then try again or reload.",
    );
    expect(screen.getByLabelText("Scratch")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();

    await startTourFromTour();
    await load.finish();
    expect(
      await screen.findByRole("button", { name: "Finish tour" }),
    ).toBeVisible();
  });

  it("shows an alert on Welcome when it fails", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="welcome" />,
    );
    await user.click(screen.getByRole("button", { name: "Start live tour" }));
    const button = screen.getByRole("button", { name: "Loading live tour…" });
    expect(button).toHaveAttribute("aria-busy", "true");
    await load.fail();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The tour couldn't load. Try again, or reload the page.",
    );
    expect(
      screen.getByRole("button", { name: "Start live tour" }),
    ).toHaveFocus();
  });

  it("checks again for an unapplied inspector edit when loading ends", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="pending" />,
    );
    await openTest();
    await startTourFromTour();
    await user.click(
      screen.getByRole("button", { name: "Leave an edit unapplied" }),
    );
    await load.finish();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Apply or discard your pending inspector edit before starting a tour.",
    );
    expect(tourStarted()).toBe(false);
  });

  it("is canceled by opening a game", async () => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="open" />,
    );
    await user.click(screen.getByRole("button", { name: "Start live tour" }));
    await openTest();
    expect(screen.queryByText("Loading the tour…")).toBeNull();
    await load.finish();
    expect(tourStarted()).toBe(false);
    expect(screen.getByLabelText("Scratch")).toBeVisible();
  });

  it.each([
    [
      "Studio home",
      async () => {
        await user.click(screen.getByRole("button", { name: "Test game" }));
        await user.click(screen.getByRole("button", { name: "Studio home" }));
      },
    ],
    ["browser Back", () => settle(() => window.history.back())],
  ])("is canceled by leaving the game with %s", async (_name, leave) => {
    const load = deferred();
    render(
      <StudioHost registry={makeRegistry(load.importView)} viewer="leave" />,
    );
    await openTest();
    await startTourFromTour();
    await leave();
    expect(
      await screen.findByRole("heading", { name: "Your games" }),
    ).toBeVisible();
    await load.finish();
    expect(tourStarted()).toBe(false);
  });

  it("is canceled by opening or closing a saved game", async () => {
    const saved = {
      id: "saved",
      title: "Saved game",
      version: 1,
      value: { name: "Saved" },
    };
    const persistence: PreviewPersistence<Draft> = {
      load: () => Promise.reject(new Error("Not linked")),
      accessDenied: () => false,
      Chooser: ({ onOpening, open, startBlock }) => (
        <>
          <button
            type="button"
            onClick={(event) => open(saved, onOpening(event.currentTarget))}
          >
            Open saved game
          </button>
          {startBlock}
        </>
      ),
      History: ({ close }) => (
        <button type="button" onClick={close}>
          Close saved game
        </button>
      ),
    };
    const load = deferred();
    render(
      <StudioHost
        registry={makeRegistry(load.importView)}
        viewer="saved"
        persistence={persistence}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Start live tour" }));
    await user.click(screen.getByRole("button", { name: "Open saved game" }));
    expect(screen.getByLabelText("Scratch")).toBeVisible();
    expect(screen.queryByText("Loading the tour…")).toBeNull();

    await startTourFromTour();
    expect(screen.getByText("Loading the tour…")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Saved game" }));
    await user.click(screen.getByRole("button", { name: "Close saved game" }));
    expect(
      await screen.findByRole("heading", { name: "Your games" }),
    ).toBeVisible();
    await load.finish();
    expect(tourStarted()).toBe(false);
  });

  it("is canceled by opening Playtest, which keeps working", async () => {
    const load = deferred();
    render(
      <StudioHost
        registry={makeRegistry(load.importView, { playtest: Playtest })}
        viewer="playtest"
      />,
    );
    await openTest();
    await startTourFromTour();
    await user.click(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Playtest",
      }),
    );
    expect(screen.queryByText("Loading the tour…")).toBeNull();
    await load.finish();
    expect(tourStarted()).toBe(false);
    pressSpace();
    expect(screen.getByText("1 spin")).toBeVisible();
  });

  it("silences a Playtest that is open behind Welcome and the tour", async () => {
    const importOptimize = () => Promise.resolve(Optimize);
    render(
      <StudioHost
        registry={makeRegistry(importOptimize, { playtest: Playtest })}
        viewer="behind"
      />,
    );
    await openTest();
    await user.click(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Playtest",
      }),
    );
    pressSpace();
    await settle(() => window.history.back());
    const start = await screen.findByRole("button", {
      name: "Start live tour",
    });
    pressSpace();
    await user.click(start);
    const finish = await screen.findByRole("button", { name: "Finish tour" });
    pressSpace();
    await user.click(finish);
    await settle(() => window.history.forward());
    await waitFor(() => expect(screen.getByText("1 spin")).toBeVisible());
    pressSpace();
    expect(screen.getByText("2 spin")).toBeVisible();
  });

  it("is canceled when another page covers Studio", async () => {
    const load = deferred();
    const registry = makeRegistry(load.importView);
    const host = render(<StudioHost registry={registry} viewer="covered" />);
    await user.click(screen.getByRole("button", { name: "Start live tour" }));
    host.rerender(<StudioHost registry={registry} viewer="covered" covered />);
    await load.finish();
    expect(tourStarted()).toBe(false);
  });
});
