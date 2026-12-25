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
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GamesError } from "../games/client";
import type { OwnedEntry } from "../games/client";
import { ArchivedGame } from "../games/revision-client";
import type { SavedDraft } from "../games/revision-client";
import type { LibraryClient } from "../library/client";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import type { Stage, StudioRegistry } from "../model/registry";
import { launchLiveTourFromTour, loadOnDemandCode } from "../tour/test-helpers";
import { StudioHost } from "./host";
import type { PreviewHistoryProps, PreviewPersistence } from "./host";
import { studioRegistry } from "./production";
import { createPreviewPersistence } from "./saved-history";
import type { Client } from "./saved-history/helpers";
import { SavedChooser } from "./saved-history/saved-chooser";

const alpha = "11111111-1111-4111-8111-111111111111";
const beta = "22222222-2222-4222-8222-222222222222";
const copyId = "44444444-4444-4444-8444-444444444444";
const template = "55555555-5555-4555-8555-555555555555";
const revision = "66666666-6666-4666-8666-666666666666";
const discardText = "Opening another game clears unsaved changes in this tab.";

type Draft = StudioDraft<LinesDraft>;
const rename = (value: LinesDraft, name: string): LinesDraft => ({
  ...value,
  symbols: value.symbols.map((symbol, index) =>
    index ? symbol : { ...symbol, name },
  ),
});

function Editor({ draft, stage }: { draft: Draft; stage: string }) {
  const { value } = useStudioValue(draft.revision);
  const steps = useStudioValue(draft.history).position;
  const pending = useStudioValue(draft.pending);
  return (
    <section aria-label={`${stage} editor`}>
      <p>
        Name {value.symbols[0]!.name}, {steps} steps
        {pending ? ", unapplied" : ""}
      </p>
      <button
        type="button"
        onClick={() => draft.edit("Rename", (now) => rename(now, "Edited"))}
      >
        Edit {stage}
      </button>
      <button
        type="button"
        onClick={() =>
          draft.setPendingEdit({
            stage: "game",
            name: "win rule",
            discard: { label: "Discard", run: () => {} },
          })
        }
      >
        Type in {stage}
      </button>
    </section>
  );
}

const editor = (stage: Stage) => ({
  requires: [],
  View: ({ draft }: { draft: Draft }) => <Editor draft={draft} stage={stage} />,
});
const registry: StudioRegistry<LinesDraft> = {
  ...studioRegistry,
  editors: {
    ...studioRegistry.editors,
    game: editor("game"),
    targets: editor("targets"),
  },
};

function entry(gameId: string, title: string, archived = false): OwnedEntry {
  return {
    access: "owner",
    gameId,
    title,
    owner: "tester",
    createdAt: 1_700_000_000,
    savedAt: 1_700_000_100,
    contentRevision: 1,
    visibility: "private",
    visibilityRevision: 1,
    archivedAt: archived ? 1_700_000_500 : null,
    hasStudioDraft: true,
  };
}

let games: OwnedEntry[];
let history: PreviewHistoryProps<LinesDraft>;
const saved = (id: string): SavedDraft<LinesDraft> => {
  const game = games.find((item) => item.gameId === id);
  if (!game) throw new GamesError("game_not_found", "Game not found.", 404);
  if (game.archivedAt !== null)
    throw new ArchivedGame({
      gameId: id,
      title: game.title,
      archivedAt: game.archivedAt,
      hasStudioDraft: true,
    });
  return { id, title: game.title, version: 1, value: orchardLines };
};
const load =
  vi.fn<(id: string, turn?: AbortSignal) => Promise<SavedDraft<LinesDraft>>>();
const addCopy = (title: string) => {
  games = [
    ...games.filter(({ gameId }) => gameId !== copyId),
    entry(copyId, title),
  ];
  return copyId;
};
const receipt = (id: string) => ({
  ...games.find((item) => item.gameId === id)!,
  readSummaries: () => Promise.resolve(new Map()),
});
const client = {
  load,
  listGames: (scope: string) =>
    Promise.resolve({
      games: games.filter(
        ({ archivedAt }) => (archivedAt !== null) === (scope === "archived"),
      ),
      next: null,
      counts: {
        active: games.filter(({ archivedAt }) => archivedAt === null).length,
        archived: games.filter(({ archivedAt }) => archivedAt !== null).length,
      },
      readSummaries: () => Promise.resolve(new Map()),
    }),
  duplicateGame: () => Promise.resolve(receipt(addCopy("Old (Copy)"))),
  setArchived: (id: string, archived: boolean) => {
    games = games.map((game) =>
      game.gameId === id
        ? { ...game, archivedAt: archived ? 1_700_000_500 : null }
        : game,
    );
    return Promise.resolve(receipt(id));
  },
  deleteGame: (id: string) => {
    games = games.filter(({ gameId }) => gameId !== id);
    return Promise.resolve(null);
  },
  renameGame: (id: string, title: string) => {
    games = games.map((game) =>
      game.gameId === id ? { ...game, title } : game,
    );
    return Promise.resolve(receipt(id));
  },
  revision: () =>
    Promise.resolve({
      id: revision,
      gameId: beta,
      name: "Shared",
      shared: true,
      value: orchardLines,
      game: { title: "Theirs", owner: "someone" },
    }),
  copy: () => Promise.resolve(addCopy("Theirs")),
} as unknown as Client;
const library = {
  list: () => Promise.resolve([{ id: template, title: "Kept template" }]),
  read: () =>
    Promise.resolve({
      title: "Kept template",
      value: orchardLines,
      origin: "Studio draft",
    }),
  fork: (_id: string, title: string) => Promise.resolve(addCopy(title)),
} as unknown as LibraryClient;

const persistence: PreviewPersistence<LinesDraft> = {
  ...createPreviewPersistence("tester", () => null),
  load: (id) => load(id),
  linkRuns: () => Promise.resolve(new Map()),
  Chooser: (props) => (
    <SavedChooser owner="tester" client={client} library={library} {...props} />
  ),
  History: (props) => {
    history = props;
    return null;
  },
};

const show = (kept = persistence) =>
  render(<StudioHost registry={registry} viewer="tester" persistence={kept} />);
const user = userEvent.setup();
const click = async (name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));
const openStage = (name: string) =>
  user.click(
    within(screen.getByRole("navigation", { name: "Studio stages" })).getByRole(
      "button",
      { name: new RegExp(`^${name}`, "u") },
    ),
  );
const editorOf = (stage: string) =>
  screen.findByRole("region", { name: `${stage} editor` });
const home = () => screen.findByRole("heading", { name: "Your games" });
const dialog = () => screen.findByRole("alertdialog");
const params = () => new URLSearchParams(window.location.search);
/** Moves through history and waits for the entry to arrive. */
const go = (delta: number) =>
  act(async () => {
    await new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      window.history.go(delta);
    });
  });
const firstSave = (id = alpha) =>
  act(() =>
    history.attach({ ...saved(id), value: history.draft.revision.get().value }),
  );
function expectNoGameInAddress() {
  expect(params().has("studio-preview")).toBe(false);
  expect(params().has("studio-section")).toBe(false);
  expect(params().has("studio-draft")).toBe(false);
}
/** Starts a template and goes back to Home, leaving the draft open. */
async function leaveTemplateOpen(edit?: "edit" | "type") {
  await click("Start 5×3 Lines");
  await editorOf("game");
  if (edit === "edit") await click("Edit game");
  if (edit === "type") await click("Type in game");
  await go(-1);
  await home();
}

beforeAll(loadOnDemandCode, 60_000);
beforeEach(() => {
  games = [entry(alpha, "Alpha"), entry(beta, "Beta")];
  load.mockReset();
  load.mockImplementation((id) => Promise.resolve().then(() => saved(id)));
  window.history.pushState(null, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("restores an entry from before a reload without reloading the open game", async () => {
  window.history.replaceState(
    null,
    "",
    `/?studio-draft=${alpha}&studio-preview=game`,
  );
  show();
  await editorOf("game");
  await openStage("Targets");
  await editorOf("targets");
  cleanup();
  show();
  await editorOf("targets");
  await click("Edit targets");
  load.mockClear();

  await go(-1);
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
  expect(load).not.toHaveBeenCalled();
  expect(params().get("studio-preview")).toBe("game");
  expect(params().get("studio-draft")).toBe(alpha);
  await go(1);
  expect(await editorOf("targets")).toHaveTextContent("Name Edited, 1 steps");
});

it("keeps a second open game when Back reaches the first one’s entries", async () => {
  window.history.replaceState(
    null,
    "",
    `/?studio-draft=${alpha}&studio-preview=game&account-page=account&kept=1`,
  );
  show();
  await editorOf("game");
  await openStage("Targets");
  await click(/Studio home/u);
  await home();
  await click("Start 5×3 Lines");
  await editorOf("game");
  await click("Edit game");
  load.mockClear();

  await go(-2);
  await home();
  expectNoGameInAddress();
  expect(params().get("account-page")).toBe("account");
  expect(params().get("kept")).toBe("1");
  expect(load).not.toHaveBeenCalled();
  await go(1);
  await home();
  expectNoGameInAddress();
  await go(1);
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
  expect(load).not.toHaveBeenCalled();
});

it("returns to the open saved game from the list, even offline", async () => {
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  firstSave();
  await click("Edit game");
  await openStage("Targets");
  await go(-2);
  await home();
  expectNoGameInAddress();

  load.mockRejectedValue(new Error("Offline"));
  await click("Open Alpha");
  expect(await editorOf("targets")).toHaveTextContent("Name Edited, 1 steps");
  expect(load).not.toHaveBeenCalled();
  expect(params().get("studio-draft")).toBe(alpha);
  expect(params().get("studio-preview")).toBe("targets");
  await go(-1);
  await home();
  expectNoGameInAddress();
});

it("returns to the open saved game under the name Home gave it", async () => {
  show();
  await click("Open Alpha");
  await editorOf("game");
  await click("Edit game");
  window.history.pushState(null, "", "/");
  await go(-1);
  await go(1);
  await home();
  await click("Actions for Alpha");
  await click("Rename Alpha");
  const rename = await screen.findByRole("dialog", { name: "Rename game" });
  await user.clear(within(rename).getByRole("textbox"));
  await user.type(within(rename).getByRole("textbox"), "Omega");
  await user.click(within(rename).getByRole("button", { name: /^Save/u }));
  await click("Open Omega");
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
  expect(history.name).toBe("Omega");
  expect(history.saved?.title).toBe("Omega");
});

it.each(["edit", "type"] as const)(
  "returns to an unsaved draft with Reopen draft after an %s",
  async (edit) => {
    show();
    await leaveTemplateOpen(edit);
    await click("Reopen draft");
    expect(await editorOf("game")).toHaveTextContent(
      edit === "edit" ? "Name Edited, 1 steps" : ", unapplied",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(params().get("studio-preview")).toBe("game");
  },
);

const choices: [string, () => Promise<unknown>, string][] = [
  ["another game", () => click("Open Alpha"), "Open Alpha"],
  ["a template", () => click("Start Pocket Lines"), "Start Pocket Lines"],
  ["Quick start", () => click("Quick start"), "Quick start"],
  [
    "New game",
    async () => {
      await click("New game");
      await click("Create draft");
    },
    "New game",
  ],
  [
    "a Personal library copy",
    async () => {
      if (!screen.queryByLabelText("Saved template"))
        await user.click(screen.getByText("Personal library"));
      await user.selectOptions(
        await screen.findByLabelText("Saved template"),
        template,
      );
      await click("Preview template");
      await click("Fork template");
    },
    "Fork template",
  ],
];

it.each(choices)(
  "asks before %s replaces edits",
  async (_name, choose, used) => {
    show();
    await leaveTemplateOpen("edit");
    await choose();
    const ask = await dialog();
    expect(ask).toHaveAccessibleName("Discard session-only changes?");
    expect(ask).toHaveAccessibleDescription(discardText);
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: used })).toHaveFocus(),
    );
    await home();
    expectNoGameInAddress();

    await choose();
    await dialog();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: used })).toHaveFocus(),
    );
    await click("Reopen draft");
    expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");

    await go(-1);
    await choose();
    await user.click(
      within(await dialog()).getByRole("button", { name: "Discard and open" }),
    );
    expect(
      await screen.findByRole("region", { name: /editor$/u }),
    ).toHaveTextContent(`Name`);
    expect(screen.queryByText(/Name Edited/u)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your games" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus(),
    );
  },
);

const menuButton = () => document.querySelector(".studio-shell-gsw")!;
it.each([
  ["Save this game to share it", () => click("Share")],
  [
    "Saved history",
    async () => {
      await user.click(menuButton());
      await click(/^Saved history/u);
    },
  ],
])("closes %s when Back moves on, for good", async (name, open) => {
  const { History } = createPreviewPersistence("tester", () => null);
  show({ ...persistence, History });
  await click("Start 5×3 Lines");
  await editorOf("game");
  await openStage("Targets");
  await editorOf("targets");
  await open();
  await screen.findByRole("dialog", { name });
  await go(-1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus(),
  );

  await open();
  await screen.findByRole("dialog", { name });
  await go(-1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(async () => expect(await home()).toHaveFocus());
  await go(1);
  await editorOf("game");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("closes the phone’s menu when Back leaves an unapplied edit for Home", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 640px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  await click("Type in game");
  await click("More");
  await screen.findByRole("dialog");
  await go(-1);
  await waitFor(async () => expect(await home()).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
  await click("Reopen draft");
  expect(await editorOf("game")).toHaveTextContent(", unapplied");
  expect(screen.queryByRole("dialog")).toBeNull();
});

const old = "77777777-7777-4777-8777-777777777777";
const oldAction = async (name: string) => {
  await click(/^Archived/u);
  await click("Actions for Old");
  await click(`${name} Old`);
};
/** Every way to open something from Home, and the saved game it leads to. */
const ways: [string, () => Promise<unknown>, string | null][] = [
  ...choices.map(
    (
      [name, choose],
      index,
    ): [string, () => Promise<unknown>, string | null] => [
      name,
      choose,
      [alpha, null, null, null, copyId][index]!,
    ],
  ),
  ["Restore & Open", () => oldAction("Restore and open"), old],
  ["Duplicate & Open", () => oldAction("Duplicate and open"), copyId],
  ["a shared copy", () => click("Copy to your games"), copyId],
];
function showEveryWay() {
  games.push(entry(old, "Old", true));
  window.history.replaceState(
    null,
    "",
    `/?studio-share=${beta}&revision=${revision}&kept=1`,
  );
  show();
}
async function expectOpened(id: string | null) {
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Your games" })).toBeNull(),
  );
  const shown = await screen.findByRole("region", { name: /editor$/u });
  expect(shown).toHaveTextContent(/, 0 steps(?!,)/u);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(params().get("studio-draft")).toBe(id);
  expect(params().has("studio-preview")).toBe(true);
  expect(params().get("kept")).toBe("1");
  await go(-1);
  await home();
  expectNoGameInAddress();
}

it.each(ways)(
  "opens %s in its own entry when Home has no edits behind it",
  async (_name, choose, id) => {
    showEveryWay();
    await leaveTemplateOpen();
    await choose();
    await expectOpened(id);
  },
);

it.each(
  ways.flatMap(([name, choose, id]) =>
    (["edit", "type"] as const).map(
      (edit) => [name, edit, choose, id] as const,
    ),
  ),
)(
  "asks before %s replaces a draft (%s), and keeps it on Cancel",
  async (name, edit, choose, id) => {
    showEveryWay();
    await leaveTemplateOpen(edit);
    await choose();
    await user.click(
      within(await dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await home();
    expectNoGameInAddress();
    await click("Reopen draft");
    expect(await editorOf("game")).toHaveTextContent(
      edit === "edit" ? "Name Edited, 1 steps" : "0 steps, unapplied",
    );

    await go(-1);
    // The first try already restored or copied this game, so the list has it.
    if (name === "Restore & Open") await click("Open Old");
    else if (name === "a shared copy") await click("Open Theirs");
    else await choose();
    await user.click(
      within(await dialog()).getByRole("button", { name: "Discard and open" }),
    );
    await expectOpened(id);
  },
);

it.each([
  ["Restore & Open", old],
  ["Duplicate", copyId],
])("opens an archived link’s game with %s", async (button, id) => {
  games.push(entry(old, "Old", true));
  window.history.replaceState(
    null,
    "",
    `/?studio-draft=${old}&studio-preview=game&kept=1`,
  );
  show();
  const card = await screen.findByRole("region", {
    name: "Archived saved game",
  });
  await user.click(within(card).getByRole("button", { name: button }));
  await expectOpened(id);
});

it.each(["edit", "type"] as const)(
  "keeps a draft (%s) while Home’s other row actions run",
  async (edit) => {
    show();
    await leaveTemplateOpen(edit);
    const row = async (action: string, title: string) => {
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: `Actions for ${title}` }),
        ).toBeEnabled(),
      );
      await click(`Actions for ${title}`);
      await click(`${action} ${title}`);
    };
    await row("Rename", "Beta");
    const title = await screen.findByRole("textbox", { name: /title|name/iu });
    await user.clear(title);
    await user.type(title, "Gamma");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /^(Rename|Save)/u,
      }),
    );
    await screen.findByRole("button", { name: "Open Gamma" });
    await row("Duplicate", "Gamma");
    await screen.findByRole("button", { name: "Open Old (Copy)" });
    await row("Archive", "Gamma");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Open Gamma" })).toBeNull(),
    );
    await row("Delete", "Alpha");
    await user.click(
      within(await dialog()).getByRole("button", {
        name: "Delete permanently",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Open Alpha" })).toBeNull(),
    );
    expectNoGameInAddress();
    expect(load).not.toHaveBeenCalled();
    await click("Reopen draft");
    expect(await editorOf("game")).toHaveTextContent(
      edit === "edit" ? "Name Edited, 1 steps" : "0 steps, unapplied",
    );
  },
);

it.each(["edit", "type"] as const)(
  "keeps a draft (%s) when the last saved game goes and Home rearranges",
  async (edit) => {
    games = [entry(alpha, "Alpha")];
    show();
    await leaveTemplateOpen(edit);
    await click("Actions for Alpha");
    await click("Delete Alpha");
    await user.click(
      within(await dialog()).getByRole("button", {
        name: "Delete permanently",
      }),
    );
    await screen.findByText(/^No saved games yet\./u);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Your games" })).toHaveFocus(),
    );
    await click("Start Pocket Lines");
    await user.click(
      within(await dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start Pocket Lines" }),
      ).toHaveFocus(),
    );
    await go(1);
    expect(await editorOf("game")).toHaveTextContent(
      edit === "edit" ? "Name Edited, 1 steps" : "0 steps, unapplied",
    );
    await go(-1);
    expect(await home()).toHaveFocus();
  },
);

it("names a saved game’s edits as unsaved", async () => {
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  firstSave();
  await click("Edit game");
  await go(-1);
  await click("Open Beta");
  expect(await dialog()).toHaveAccessibleName("Discard unsaved changes?");
});

it("asks before a copy opens and keeps the copy in the list", async () => {
  games.push(entry(copyId.replaceAll("4", "7"), "Old", true));
  show();
  await leaveTemplateOpen("edit");
  await click(/^Archived/u);
  await click("Actions for Old");
  await click("Duplicate and open Old");
  await user.click(
    within(await dialog()).getByRole("button", { name: "Cancel" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Actions for Old" }),
    ).toHaveFocus(),
  );
  await click(/^Active/u);
  expect(
    await screen.findByRole("button", { name: "Open Old (Copy)" }),
  ).toBeVisible();
});

it("asks before a shared copy opens", async () => {
  window.history.replaceState(
    null,
    "",
    `/?studio-share=${beta}&revision=${revision}`,
  );
  show();
  await screen.findByRole("button", { name: "Copy to your games" });
  await leaveTemplateOpen("edit");
  await click("Copy to your games");
  await user.click(
    within(await dialog()).getByRole("button", { name: "Cancel" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Copy to your games" }),
    ).toHaveFocus(),
  );
  expect(
    await screen.findByRole("button", { name: "Open Theirs" }),
  ).toBeVisible();
});

it("closes the question when Back moves on", async () => {
  window.history.pushState(null, "", "/");
  show();
  await leaveTemplateOpen("edit");
  await click("Open Alpha");
  await dialog();
  await go(-1);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await go(2);
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
});

function slowLoad() {
  let finish = () => {};
  load.mockImplementation(
    (id) =>
      new Promise((resolve) => {
        finish = () => resolve(saved(id));
      }),
  );
  return () =>
    act(async () => {
      finish();
      await Promise.resolve();
    });
}

it("drops a game that loads after Forward leaves Home", async () => {
  show();
  await leaveTemplateOpen("edit");
  const finish = slowLoad();
  await click("Open Alpha");
  await go(1);
  await editorOf("game");
  await finish();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
  expect(params().has("studio-draft")).toBe(false);
});

it("drops a game that loads after Back reaches another Home entry", async () => {
  window.history.pushState(null, "", "/?kept=1");
  show();
  await home();
  const finish = slowLoad();
  await click("Open Alpha");
  await go(-1);
  await finish();
  await home();
  expectNoGameInAddress();
  expect(
    await screen.findByRole("button", { name: "Open Alpha" }),
  ).toBeEnabled();
});

const openings: [string, string | RegExp, () => Promise<unknown>][] = [
  ["a game", "Open Alpha", () => click("Open Alpha")],
  [
    "a copy of an archived game",
    "Actions for Old",
    async () => {
      await click(/^Archived/u);
      await click("Actions for Old");
      await click("Duplicate and open Old");
    },
  ],
  ["a shared copy", /^Copy/u, () => click("Copy to your games")],
  [
    "a Personal library copy",
    "Fork template",
    async () => {
      await user.click(screen.getByText("Personal library"));
      await user.selectOptions(
        await screen.findByLabelText("Saved template"),
        template,
      );
      await click("Preview template");
      await click("Fork template");
    },
  ],
];
it.each(openings)(
  "frees Home at once when Back leaves %s that is slow to load",
  async (_name, used, choose) => {
    games.push(entry(copyId.replaceAll("4", "7"), "Old", true));
    window.history.pushState(
      null,
      "",
      `/?studio-share=${beta}&revision=${revision}`,
    );
    show();
    await screen.findByRole("button", { name: "Copy to your games" });
    let fail: (error: Error) => void = () => {};
    load.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    await choose();
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    const button = () => screen.getByRole("button", { name: used });
    expect(button()).toBeDisabled();
    window.history.pushState(null, "", window.location.href);
    await go(-1);
    await waitFor(() => expect(button()).toBeEnabled());
    expect(load.mock.calls[0]![1]!.aborted).toBe(true);
    await act(async () => {
      fail(new Error("The slow load failed."));
      await Promise.resolve();
    });
    expect(screen.queryByText("The slow load failed.")).toBeNull();
    if (used !== "Open Alpha") {
      await click(/^Active/u);
      await screen.findByRole("button", {
        name: /^Open (?:Old \(Copy\)|Theirs|Kept template)$/u,
      });
    }
  },
);

it("drops a copy made in a game once Back shows Home", async () => {
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  await click("Edit game");
  const { open, onOpening } = history;
  const turn = onOpening(document.body);
  await go(-1);
  act(() => open(saved(beta), turn));
  await home();
  expectNoGameInAddress();
  await go(1);
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
});

it("leaves Home’s address alone when a first save ends there", async () => {
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  const { attach } = history;
  await go(-1);
  act(() => attach(saved(alpha)));
  await home();
  expectNoGameInAddress();
  load.mockClear();
  await click("Open Alpha");
  await editorOf("game");
  expect(load).not.toHaveBeenCalled();
});

it("keeps the next draft when an earlier game finishes closing", async () => {
  show();
  await click("Open Alpha");
  await editorOf("game");
  const { close } = history;
  await click(/Studio home/u);
  await click("Start 5×3 Lines");
  await editorOf("game");
  await click("Edit game");
  act(() => close());
  expect(await editorOf("game")).toHaveTextContent("Name Edited, 1 steps");
});

it("loads a saved game’s entry when no game is open", async () => {
  window.history.replaceState(
    null,
    "",
    `/?studio-draft=${alpha}&studio-preview=game`,
  );
  show();
  await editorOf("game");
  await openStage("Targets");
  await click(/Studio home/u);
  await home();
  await go(-1);
  await editorOf("game");
  expect(params().get("studio-draft")).toBe(alpha);
});

it.each([
  ["archived", () => (games = [entry(alpha, "Alpha", true)])],
  ["inaccessible", () => (games = [])],
] as const)("explains an %s game that Back reaches", async (kind, change) => {
  window.history.replaceState(
    null,
    "",
    `/?studio-draft=${alpha}&studio-preview=game`,
  );
  show();
  await editorOf("game");
  await openStage("Targets");
  await click(/Studio home/u);
  await home();
  change();
  await go(-1);
  if (kind === "archived") {
    await screen.findByRole("region", { name: "Archived saved game" });
    await go(1);
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Archived saved game" }),
      ).toBeNull(),
    );
  } else {
    await screen.findByText(
      "This Lines draft is unavailable for the current account.",
    );
    expectNoGameInAddress();
  }
});

it("drops an address’s game when Back moves on before it loads", async () => {
  window.history.pushState(null, "", `/?studio-draft=${alpha}`);
  const finish = slowLoad();
  show();
  await waitFor(() => expect(load).toHaveBeenCalled());
  await go(-1);
  await finish();
  await home();
  expectNoGameInAddress();
});

it("opens the member’s choice over a slower game in the address", async () => {
  window.history.pushState(null, "", `/?studio-draft=${alpha}`);
  const finish = slowLoad();
  show();
  await waitFor(() => expect(load).toHaveBeenCalledWith(alpha));
  load.mockImplementation((id) => Promise.resolve(saved(id)));
  const choice = await screen.findByRole("button", { name: "Open Beta" });
  await user.click(choice);
  await finish();
  await editorOf("game");
  expect(history.name).toBe("Beta");
  expect(params().get("studio-draft")).toBe(beta);
});

it.each([undefined, "edit", "type"] as const)(
  "keeps the draft open behind Home when a tour started there ends (%s)",
  async (edit) => {
    window.history.replaceState(
      null,
      "",
      `/?studio-draft=${alpha}&studio-preview=game`,
    );
    show();
    await editorOf("game");
    await openStage("Targets");
    await click(/Studio home/u);
    await click("Start 5×3 Lines");
    await editorOf("game");
    if (edit === "edit") await click("Edit game");
    if (edit === "type") await click("Type in game");
    await go(-1);
    await home();
    load.mockClear();
    await click("Start live tour");
    await waitFor(() =>
      expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull(),
    );
    await go(-1);
    await home();
    expect(load).not.toHaveBeenCalled();
    await go(1);
    expect(await editorOf("game")).toHaveTextContent(
      { edit: "Name Edited, 1 steps", type: "unapplied", none: "0 steps" }[
        edit ?? "none"
      ],
    );
    expect(params().has("studio-draft")).toBe(false);
  },
);

const endTour = async () => {
  await waitFor(() =>
    expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull(),
  );
  await user.click(screen.getAllByRole("button", { name: "End tour" })[0]!);
};

it("asks about a template chosen over a slower game, not the game", async () => {
  show();
  await leaveTemplateOpen("edit");
  const finish = slowLoad();
  await click("Open Beta");
  await click("Start Pocket Lines");
  const ask = await dialog();
  await finish();
  await user.click(
    within(ask).getByRole("button", { name: "Discard and open" }),
  );
  await editorOf("game");
  expect(params().has("studio-draft")).toBe(false);
  expect(history.saved).toBeUndefined();
});

it.each([
  ["a template’s question is canceled", "Start Pocket Lines"],
  ["New game opens", "New game"],
])("drops a slower game once %s", async (_name, button) => {
  show();
  await leaveTemplateOpen("edit");
  const finish = slowLoad();
  await click("Open Beta");
  await click(button);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await finish();
  await home();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expectNoGameInAddress();
});

it("drops a slower game once a tour has started and ended", async () => {
  show();
  await home();
  const finish = slowLoad();
  await click("Open Beta");
  await click("Start live tour");
  await endTour();
  await finish();
  await home();
  expect(screen.queryByRole("region", { name: /editor$/u })).toBeNull();
  expectNoGameInAddress();
});

it("drops a copy made in a game once a tour has started and ended", async () => {
  show();
  await click("Open Alpha");
  await editorOf("game");
  const turn = history.onOpening(document.body);
  const { open } = history;
  await launchLiveTourFromTour(user);
  await endTour();
  act(() => open(saved(beta), turn));
  await editorOf("game");
  expect(history.name).toBe("Alpha");
});

it("drops the address’s game for good once New game opens", async () => {
  window.history.replaceState(null, "", `/?studio-draft=${alpha}`);
  const finish = slowLoad();
  show();
  await waitFor(() => expect(load).toHaveBeenCalledWith(alpha));
  await click("New game");
  await finish();
  await screen.findByRole("dialog", { name: "New game" });
  await click("Cancel");
  await home();
  expect(screen.queryByRole("region", { name: /editor$/u })).toBeNull();
  expectNoGameInAddress();
});

it("closes the question when the open game finishes closing", async () => {
  show();
  await click("Open Alpha");
  await editorOf("game");
  await click("Edit game");
  const { close } = history;
  await click(/Studio home/u);
  await dialog();
  act(() => close());
  await home();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expectNoGameInAddress();
  await click("Open Beta");
  await editorOf("game");
  expect(history.name).toBe("Beta");
});

it("closes Home’s question when the draft behind it finishes closing", async () => {
  window.history.pushState(null, "", "/");
  show();
  await click("Start 5×3 Lines");
  await editorOf("game");
  firstSave();
  await click("Edit game");
  const { close } = history;
  await go(-1);
  await click("Open Beta");
  await dialog();
  act(() => close());
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await home();
  await click("Open Beta");
  await editorOf("game");
  expect(history.name).toBe("Beta");
});

it("keeps a tour running when the game under it finishes closing", async () => {
  show();
  await click("Open Alpha");
  await editorOf("game");
  const { close } = history;
  await launchLiveTourFromTour(user);
  await waitFor(() =>
    expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull(),
  );
  load.mockClear();
  act(() => close());
  expect(document.querySelector("[data-tour-sandbox]")).not.toBeNull();
  await endTour();
  await home();
  expectNoGameInAddress();
  expect(load).not.toHaveBeenCalled();
});

// Safari doesn't focus a button when it is clicked, and neither does this.
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));

it.each([
  ["Open Beta", "Open Beta"],
  ["Start Pocket Lines", "Start Pocket Lines"],
  ["Quick start", "Quick start"],
  ["Duplicate and open Old", "Actions for Old"],
  ["Copy to your games", "Copy to your games"],
])(
  "returns focus after %s without relying on click focus",
  async (choice, used) => {
    games.push(entry(copyId.replaceAll("4", "7"), "Old", true));
    window.history.replaceState(
      null,
      "",
      `/?studio-share=${beta}&revision=${revision}`,
    );
    show();
    await leaveTemplateOpen("edit");
    if (used === "Actions for Old") {
      await press(/^Archived/u);
      await press(used);
    }
    const button = await screen.findByRole("button", { name: choice });
    await waitFor(() => expect(button).toBeEnabled());
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.click(button);
    fireEvent.click(
      within(await dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: used })).toHaveFocus(),
    );
  },
);
