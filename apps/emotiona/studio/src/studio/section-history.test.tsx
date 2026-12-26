import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { SavedDraft } from "../games/revision-client";
import { signal, useStudioValue } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { gameView } from "../model/lines-game-view";
import { stageOrder, stages } from "../model/registry";
import type { EditorProps, Stage, StudioRegistry } from "../model/registry";
import { selectGameView } from "../editor/select-game-view";
import { targetView } from "../model/live-mix-display";
import { resetToasts } from "@slotbench/ui/toast";
import { launchLiveTourFromTour, loadOnDemandCode } from "../tour/test-helpers";
import { StudioHost } from "./host";
import type { PreviewHistoryProps, PreviewPersistence } from "./host";
import { studioRegistry } from "./production";

const selection = signal<{ settled: boolean; current: object | null }>({
  settled: true,
  current: null,
});
vi.mock("../runs/selection", async (load) => ({
  ...(await load<typeof import("../runs/selection")>()),
  useGenerationSelection: () => useStudioValue(selection),
}));

const alpha = "11111111-1111-4111-8111-111111111111";
const beta = "22222222-2222-4222-8222-222222222222";

function Editor({
  draft,
  stage,
  openStage,
  draftBlocker,
}: EditorProps<LinesDraft> & { stage: Stage }) {
  const pending = useStudioValue(draft.pending);
  const first = useStudioValue(draft.revision).value.symbols[0]!.name;
  return (
    <section aria-label={`${stage} editor`}>
      <p>
        {first}
        {pending ? ", unapplied" : ""}
      </p>
      <button
        type="button"
        onClick={() =>
          draft.edit("Rename", (now) => ({
            ...now,
            symbols: now.symbols.map((symbol, index) =>
              index ? symbol : { ...symbol, name: "Edited" },
            ),
          }))
        }
      >
        Edit
      </button>
      <button
        type="button"
        onClick={() =>
          draft.setPendingEdit({
            stage: "game",
            name: "win rule",
            discard: { label: "Discard", run: () => {} },
            reveal: () => gameView(draft).set("Win Rules"),
          })
        }
      >
        Type a rule
      </button>
      <button type="button" onClick={() => draft.setPending(false)}>
        Forget the rule
      </button>
      <button type="button" onClick={() => draftBlocker?.open()}>
        Review the rule
      </button>
      <button
        type="button"
        onClick={() => {
          openStage("targets");
          targetView(draft).set("features");
        }}
      >
        Stage first
      </button>
      <button
        type="button"
        onClick={() => {
          selectGameView(draft, "Reels");
          openStage("game");
        }}
      >
        Section first
      </button>
    </section>
  );
}

const registry: StudioRegistry<LinesDraft> = {
  ...studioRegistry,
  editors: Object.fromEntries(
    stageOrder.map((stage) => [
      stage,
      {
        ...studioRegistry.editors[stage]!,
        View: (props: EditorProps<LinesDraft>) => (
          <Editor {...props} stage={stage} />
        ),
      },
    ]),
  ),
  playtest: () => <p>The cabinet</p>,
};

const saved = (id: string): SavedDraft<LinesDraft> => ({
  id,
  title: id === alpha ? "Alpha" : "Beta",
  version: 1,
  value: orchardLines,
});
const load =
  vi.fn<(id: string, turn: AbortSignal) => Promise<SavedDraft<LinesDraft>>>();
let history: PreviewHistoryProps<LinesDraft>;
const persistence: PreviewPersistence<LinesDraft> = {
  load,
  accessDenied: () => false,
  Chooser: ({ onOpening, returnToOpen, open, startBlock }) => (
    <>
      {[alpha, beta].map((id) => (
        <button
          key={id}
          type="button"
          onClick={({ currentTarget }) => {
            const turn = onOpening(currentTarget);
            const { title } = saved(id);
            if (returnToOpen?.(id, title, turn)) return;
            void load(id, turn).then((game) => open(game, turn));
          }}
        >
          Open {saved(id).title}
        </button>
      ))}
      {startBlock}
    </>
  ),
  History: (props) => {
    history = props;
    return null;
  },
};

const user = userEvent.setup();
const show = (address?: string) => {
  if (address) window.history.replaceState(null, "", address);
  return render(
    <StudioHost
      registry={registry}
      viewer="tester"
      persistence={persistence}
    />,
  );
};
const click = async (name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));
const rail = async (name: Stage) =>
  user.click(
    within(screen.getByRole("navigation", { name: "Studio stages" })).getByRole(
      "button",
      { name: new RegExp(`^${stages[name]}`, "u") },
    ),
  );
const section = (name: string) =>
  user.click(screen.getByRole("button", { name }));
const heading = (name: string) =>
  screen.findByRole("heading", { level: 1, name });
const editorOf = (stage: Stage) =>
  screen.getByRole("region", { name: `${stage} editor` });
const home = () => heading("Your games");
const query = () => {
  const params = new URLSearchParams(window.location.search);
  return [
    params.get("studio-preview"),
    params.get("studio-section"),
    params.get("studio-draft"),
  ];
};
/** Runs an action and says how many entries it added. */
async function entries(run: () => Promise<unknown>) {
  const before = window.history.length;
  await run();
  await act(async () => {
    await Promise.resolve();
  });
  return window.history.length - before;
}
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
/** Moves through history and waits for the entry to arrive. */
const go = async (delta: number) => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      window.history.go(delta);
    });
  });
  await settle();
};
const start = async () => {
  await click("Start 5×3 Lines");
  await heading("Overview");
};
const result = (settled: boolean, current: object | null = null) =>
  act(() => selection.set({ settled, current }));

beforeAll(loadOnDemandCode, 60_000);
beforeEach(() => {
  load.mockReset();
  load.mockImplementation((id) => Promise.resolve(saved(id)));
  selection.set({ settled: true, current: { id: "run" } });
  // Leave an entry behind Studio that it never wrote.
  window.history.pushState(null, "", "/");
  window.history.pushState(null, "", "/");
});
afterEach(() => {
  resetToasts();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("adds one entry for each section, and none for the one that is open", async () => {
  show();
  await start();
  expect(query()).toEqual(["game", null, null]);
  expect(await entries(() => section("Reels"))).toBe(1);
  expect(query()).toEqual(["game", "reels", null]);
  expect(await entries(() => section("Win rules"))).toBe(1);
  expect(query()).toEqual(["game", "win-rules", null]);
  expect(await entries(() => section("Win rules"))).toBe(0);
  expect(await entries(() => section("Overview"))).toBe(1);
  expect(query()).toEqual(["game", null, null]);

  await go(-1);
  await waitFor(async () => expect(await heading("Win rules")).toHaveFocus());
  await go(-1);
  await heading("Reels");
  expect(query()).toEqual(["game", "reels", null]);
  await go(-1);
  await heading("Overview");
  await go(3);
  await heading("Overview");
  expect(query()).toEqual(["game", null, null]);
});

it("leaves focus on a section picked in the rail", async () => {
  show();
  await start();
  await section("Reels");
  expect(screen.getByRole("button", { name: "Reels" })).toHaveFocus();
});

it.each([
  ["the stage first", "Stage first", ["targets", "features"], "Win rules"],
  ["the section first", "Section first", ["game", "reels"], "Payout mix"],
])("adds one entry for a jump that changes %s", async (_n, used, to, from) => {
  show();
  await start();
  await section("Win rules");
  if (used === "Section first") await rail("targets");
  expect(await entries(() => click(used))).toBe(1);
  expect(query().slice(0, 2)).toEqual(to);
  await go(-1);
  await heading(from);
  await go(1);
  expect(query().slice(0, 2)).toEqual(to);
});

it.each([
  [
    "Jump to",
    async () => {
      await click("Jump to");
      await user.type(await screen.findByRole("combobox"), "par sheet");
      await user.keyboard("{Enter}");
      await heading("PAR sheet");
    },
    ["export", "par-sheet"],
  ],
  ["G then a number", () => user.keyboard("g2"), ["targets", null]],
  ["Continue", () => click("Continue to Targets"), ["targets", null]],
] as const)("adds one entry for %s", async (_name, run, to) => {
  show();
  await start();
  await section("Win rules");
  expect(await entries(run)).toBe(1);
  expect(query().slice(0, 2)).toEqual(to);
  await go(-1);
  await heading("Win rules");
});

it("adds one entry for going to a pending edit", async () => {
  show();
  await start();
  await section("Win rules");
  await click("Type a rule");
  await rail("targets");
  await go(-1);
  await heading("Win rules");
  expect(editorOf("game")).toHaveTextContent("unapplied");
  await go(1);
  await heading("Payout mix");
  expect(await entries(() => click("Review the rule"))).toBe(1);
  expect(query()).toEqual(["game", "win-rules", null]);
});

it("adds an entry for a saved game opened from Home or a copy", async () => {
  show();
  await home();
  expect(await entries(() => click("Open Alpha"))).toBe(1);
  await heading("Overview");
  expect(query()).toEqual(["game", null, alpha]);
  await section("Theme");
  const turn = history.onOpening(document.body);
  expect(
    await entries(async () => {
      act(() => history.open(saved(beta), turn));
      await heading("Overview");
    }),
  ).toBe(1);
  expect(query()).toEqual(["game", null, beta]);

  // The copy is open, so the first game’s entries show Home.
  await go(-1);
  await waitFor(async () => expect(await home()).toHaveFocus());
  expect(query()).toEqual([null, null, null]);
  await go(1);
  await heading("Overview");
  expect(query()).toEqual(["game", null, beta]);
});

it("adds the open draft’s section when Home returns to it", async () => {
  show();
  await start();
  await section("Theme");
  await go(-2);
  await home();
  // One entry takes the place of the two that were ahead of Home.
  expect(await entries(() => click("Reopen draft"))).toBe(-1);
  await heading("Theme");
  expect(query()).toEqual(["game", "theme", null]);
  act(() => history.attach(saved(alpha)));
  expect(query()).toEqual(["game", "theme", alpha]);
  await go(-1);
  await click("Open Alpha");
  await heading("Theme");
  expect(query()).toEqual(["game", "theme", alpha]);
  expect(load).not.toHaveBeenCalled();
  await go(-1);
  await home();
});

it("adds the draft ID to the current entry on the first save", async () => {
  show();
  await start();
  await section("Reels");
  expect(
    await entries(() => {
      act(() => history.attach(saved(alpha)));
      return Promise.resolve();
    }),
  ).toBe(0);
  expect(query()).toEqual(["game", "reels", alpha]);
});

it.each<[string, string, string, string?]>([
  ["a section", "game&studio-section=win-rules", "Win rules", "win-rules"],
  ["a section with a result", "export&studio-section=package", "Package"],
  ["no section", "game", "Overview"],
  ["an unknown section", "game&studio-section=nope", "Overview"],
  ["another stage’s section", "targets&studio-section=reels", "Payout mix"],
  ["a stage without sections", "generate&studio-section=reels", "Generate"],
])(
  "opens a link with %s in place",
  async (_name, link, title, slug?: string) => {
    const address = `/?studio-draft=${alpha}&studio-preview=${link}`;
    expect(
      await entries(async () => {
        show(address);
        await heading(title);
      }),
    ).toBe(0);
    expect(query()).toEqual([
      link.split("&")[0],
      slug ?? (title === "Package" ? "package" : null),
      alpha,
    ]);
  },
);

it("keeps the section when an unsaved draft is reloaded", async () => {
  const first = show();
  await start();
  await section("Paylines");
  first.unmount();
  show();
  await heading("Paylines");
  expect(query()).toEqual(["game", "paylines", null]);
});

it("shows loading rows until the result check ends, then the linked section", async () => {
  selection.set({ settled: false, current: null });
  show(`/?studio-draft=${alpha}&studio-preview=export&studio-section=package`);
  await heading("Package");
  expect(screen.getByText("Checking the result")).toHaveAttribute(
    "role",
    "status",
  );
  expect(screen.queryByRole("region", { name: "export editor" })).toBeNull();
  expect(query()).toEqual(["export", "package", alpha]);
  await section("PAR sheet");
  expect(screen.getByRole("region", { name: "export editor" })).toBeVisible();
  await go(-1);
  await screen.findByText("Checking the result");
  result(true, { id: "run" });
  expect(screen.getByRole("region", { name: "export editor" })).toBeVisible();
  await heading("Package");
  expect(query()).toEqual(["export", "package", alpha]);
});

it("replaces only a locked entry, so Back never returns to it", async () => {
  show(`/?studio-draft=${alpha}&studio-preview=game`);
  await heading("Overview");
  await rail("analyze");
  await section("Sessions");
  await section("Distribution");
  await go(-1);
  await heading("Sessions");
  result(false);
  await screen.findByText("Checking the result");
  expect(
    await entries(async () => {
      result(true);
      await heading("Parameter sweep");
    }),
  ).toBe(0);
  expect(
    screen.getAllByText("Generate or select a result first")[0],
  ).toBeVisible();
  expect(query()).toEqual(["analyze", "parameter-sweep", alpha]);
  await go(-1);
  await heading("Parameter sweep");
  expect(query()).toEqual(["analyze", "parameter-sweep", alpha]);
  await go(-1);
  await heading("Overview");
  await go(3);
  await heading("Parameter sweep");
  await go(-3);
  await heading("Overview");
});

it("opens Readiness from another stage, and Package from its entry", async () => {
  show();
  await start();
  for (const open of [() => rail("export"), () => user.keyboard("g6")]) {
    await rail("export");
    await section("Package");
    await rail("generate");
    expect(await entries(open)).toBe(1);
    await heading("Readiness");
    expect(query()).toEqual(["export", null, null]);
  }
  await go(-2);
  await heading("Package");
  expect(query()).toEqual(["export", "package", null]);
});

it("replaces Home’s entry when the game closes", async () => {
  show();
  await start();
  await section("Reels");
  expect(await entries(() => click(/Studio home/u))).toBe(0);
  await home();
  expect(query()).toEqual([null, null, null]);
});

it("adds no entry for Playtest, and closes it only when the section moves", async () => {
  show();
  await start();
  await section("Reels");
  expect(
    await entries(() =>
      user.click(screen.getAllByRole("button", { name: /Playtest/u })[0]!),
    ),
  ).toBe(0);
  expect(await screen.findByText("The cabinet")).toBeVisible();
  await go(-2);
  await home();
  await go(2);
  expect(screen.getByText("The cabinet")).toBeVisible();
  await go(-1);
  await waitFor(() =>
    expect(screen.getByText("The cabinet")).not.toBeVisible(),
  );
  expect(await heading("Overview")).toHaveFocus();
});

it("stays where an unapplied edit would lose its section", async () => {
  show();
  await start();
  await section("Win rules");
  await rail("targets");
  await rail("game");
  await click("Type a rule");
  await go(-1);
  await heading("Payout mix");
  await go(-1);
  await heading("Win rules");
  await go(1);
  await heading("Payout mix");
  await go(-2);
  expect(
    await screen.findByText(
      "Apply or discard the unapplied win rule edit first.",
    ),
  ).toBeVisible();
  await heading("Payout mix");
  expect(query()).toEqual(["targets", null, null]);

  await click("Forget the rule");
  await go(-2);
  await heading("Overview");
});

it("ends on the edit’s entry after two quick presses", async () => {
  show();
  await start();
  await section("Reels");
  await section("Win rules");
  await click("Type a rule");
  await act(async () => {
    window.history.back();
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await heading("Win rules");
  expect(query()).toEqual(["game", "win-rules", null]);
  await click("Forget the rule");
  await go(-1);
  await heading("Reels");
});

it("keeps the edit’s section when Home leads to another one", async () => {
  show();
  await start();
  await section("Win rules");
  await click("Type a rule");
  await go(-2);
  await home();
  await go(1);
  await heading("Win rules");
  expect(editorOf("game")).toHaveTextContent("unapplied");
  expect(screen.queryByText(/Apply or discard/u)).toBeNull();
  expect(query()).toEqual(["game", "win-rules", null]);
});

it("loads the section a saved game’s entry names", async () => {
  show(`/?studio-draft=${alpha}&studio-preview=game`);
  await heading("Overview");
  await section("Reels");
  await section("Theme");
  await click(/Studio home/u);
  await home();
  await go(-1);
  await heading("Reels");
  expect(load).toHaveBeenCalledTimes(2);
});

it("follows the address while a saved game loads", async () => {
  show(`/?studio-draft=${alpha}&studio-preview=game`);
  await heading("Overview");
  await section("Reels");
  await section("Theme");
  await click(/Studio home/u);
  await home();
  const finish: (() => void)[] = [];
  load.mockImplementation(
    (id) => new Promise((resolve) => finish.push(() => resolve(saved(id)))),
  );
  await go(-1);
  await go(-1);
  await act(async () => {
    for (const end of finish) end();
    await Promise.resolve();
  });
  await heading("Overview");
  expect(query()).toEqual(["game", null, alpha]);
});

it("catches up after the browser refuses an entry", async () => {
  show();
  await start();
  await section("Reels");
  await section("Theme");
  vi.spyOn(window.history, "pushState").mockImplementationOnce(() => {
    throw new DOMException("Too many calls", "SecurityError");
  });
  await rail("targets");
  await heading("Payout mix");
  expect(query()).toEqual(["game", "theme", null]);
  await go(-1);
  await heading("Reels");
  expect(await entries(() => section("Paylines"))).toBeLessThanOrEqual(1);
  expect(query()).toEqual(["game", "paylines", null]);
  await go(-1);
  await heading("Reels");
});

it("leaves focus where the member has moved it after Back", async () => {
  show();
  await start();
  await section("Reels");
  await act(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        window.history.back();
      }),
  );
  // Nothing may wait here: Studio moves focus again two timers later.
  expect(
    screen.getByRole("heading", { level: 1, name: "Overview" }),
  ).toHaveFocus();
  const theme = screen.getByRole("button", { name: "Theme" });
  act(() => {
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    theme.focus();
  });
  await settle();
  expect(theme).toHaveFocus();
});

it("ignores a popstate that moves nothing", async () => {
  show();
  await start();
  await section("Reels");
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
  await heading("Reels");
  expect(await entries(() => section("Theme"))).toBe(1);
  expect(query()).toEqual(["game", "theme", null]);
});

it.each(["Home", "a draft"])(
  "returns to the covered entry when Back ends a tour started from %s",
  async (from) => {
    if (from === "Home") {
      window.history.pushState(null, "", "/?later=1");
      await go(-1);
    }
    show(from === "Home" ? "/?kept=1" : undefined);
    if (from === "Home") await click("Start live tour");
    else {
      await start();
      await section("Reels");
      await section("Theme");
      await launchLiveTourFromTour(user);
    }
    await waitFor(() =>
      expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull(),
    );
    const before = [window.location.href, window.history.length];
    await go(-1);
    await waitFor(() =>
      expect(document.querySelector("[data-tour-sandbox]")).toBeNull(),
    );
    // Long enough for a return that missed its entry to go on past it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect([window.location.href, window.history.length]).toEqual(before);
    if (from === "Home") return void (await home());
    await heading("Theme");
    await go(-1);
    await heading("Reels");
  },
);

it("closes the question about leaving when Back moves on, for good", async () => {
  show();
  await start();
  await section("Reels");
  await click("Edit");
  await user.click(document.querySelector(".studio-shell-gsw")!);
  await click("Studio home");
  await screen.findByRole("alertdialog");
  await go(-1);
  await waitFor(async () => expect(await heading("Overview")).toHaveFocus());
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await go(1);
  await heading("Reels");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("returns to Home when Back is pressed twice to end its tour", async () => {
  window.history.pushState(null, "", "/?later=1");
  await go(-1);
  show("/?kept=1");
  await click("Start live tour");
  await waitFor(() =>
    expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull(),
  );
  const { href } = window.location;
  const jump = window.history.go.bind(window.history);
  const returns = vi.spyOn(window.history, "go").mockImplementation((delta) => {
    if (returns.mock.calls.length > 1) return jump(delta);
    // The second press lands before the first return does.
    window.addEventListener("popstate", () => jump(delta), { once: true });
    jump(-1);
  });
  await act(async () => {
    jump(-1);
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(window.location.href).toBe(href);
  expect(returns).toHaveBeenCalledTimes(2);
  await home();
});

it("closes the Sign out question when Back moves on", async () => {
  window.history.pushState(null, "", "/");
  render(
    <StudioHost
      registry={registry}
      viewer="tester"
      persistence={persistence}
      shellAccount={{ username: "tester", onSignOut: () => {} } as never}
    />,
  );
  await start();
  await section("Reels");
  await click("Edit");
  await click(/^Account/u);
  await click("Sign out");
  await screen.findByRole("alertdialog");
  await go(-1);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(async () => expect(await heading("Overview")).toHaveFocus());
});

it.each([
  ["Jump to", "{Control>}k{/Control}"],
  ["Keyboard shortcuts", "?"],
])("closes %s when Back moves on", async (name, keys) => {
  show();
  await start();
  await section("Reels");
  await user.keyboard(keys);
  await screen.findByRole("dialog", { name });
  await go(-1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(async () => expect(await heading("Overview")).toHaveFocus());

  await user.keyboard(keys);
  await screen.findByRole("dialog", { name });
  await go(-1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(async () => expect(await home()).toHaveFocus());
  await go(1);
  await heading("Overview");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("drops the address’s game once a choice follows a tour that failed", async () => {
  const turns: AbortSignal[] = [];
  load.mockImplementation((_id, turn) => {
    turns.push(turn);
    return new Promise(() => {});
  });
  const view = registry.editors.optimize!;
  const { View } = view;
  Object.assign(view, {
    View: {
      loaded: () => undefined,
      load: () => Promise.reject(new Error("Offline")),
    },
  });
  try {
    show(`/?studio-draft=${alpha}`);
    await waitFor(() => expect(turns).toHaveLength(1));
    await click("Start live tour");
    await screen.findByText(/The tour couldn't load/u);
    expect(turns[0]!.aborted).toBe(true);
    expect(query()[2]).toBe(alpha);
    await click("New game");
    expect(query()).toEqual([null, null, null]);
  } finally {
    Object.assign(view, { View });
  }
});

it("drops the address’s game once a choice cancels a slow tour", async () => {
  load.mockImplementation(() => new Promise(() => {}));
  const view = registry.editors.optimize!;
  const { View } = view;
  Object.assign(view, {
    View: { loaded: () => undefined, load: () => new Promise(() => {}) },
  });
  try {
    show(`/?studio-draft=${alpha}`);
    await waitFor(() => expect(load).toHaveBeenCalled());
    await click("Start live tour");
    await start();
    await go(-1);
    await home();
    expect(query()).toEqual([null, null, null]);
  } finally {
    Object.assign(view, { View });
  }
});
