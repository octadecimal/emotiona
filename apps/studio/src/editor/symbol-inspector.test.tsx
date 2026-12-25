import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { StudioSavedGameIdProvider } from "../stage-kit/saved-game-id";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { SymbolDetails } from "./symbol-inspector";

const GAME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const A = "a".repeat(64);
const symbol = orchardLines.symbols[0]!;
const artwork = {
  assetId: A,
  mimeType: "image/svg+xml",
  width: 64,
  height: 48,
} as const;

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const stored = () =>
  Response.json(
    { ...artwork, bytes: 6, url: `/api/games/${GAME}/assets/${A}` },
    { status: 201 },
  );
const svg = () => new File(["<svg/>"], "gem.svg", { type: "image/svg+xml" });

/** Leaves the next upload unanswered until the returned function runs. */
function holdUpload() {
  let finish: (response: Response) => void = () => undefined;
  fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  return () => finish(stored());
}

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function open(initial: unknown = orchardLines, gameId: string | null = GAME) {
  const draft = createStudioDraft(
    decodeLinesDraft(initial),
    decodeLinesDraft,
    "base",
  );
  draft.select({ kind: "symbol", id: symbol.id });
  const ui = (id: string | null) => (
    <StudioSavedGameIdProvider gameId={id ?? undefined}>
      <SymbolDetails
        draft={draft}
        stage="game"
        available={["game"]}
        inspect={() => undefined}
        openStage={() => undefined}
      />
    </StudioSavedGameIdProvider>
  );
  const view = render(ui(gameId));
  return {
    draft,
    container: view.container,
    setGame: (id: string) => view.rerender(ui(id)),
    art: () => draft.revision.get().value.symbols[0]?.artwork,
  };
}

const decorated: LinesDraft = {
  ...orchardLines,
  symbols: orchardLines.symbols.map((item, index) =>
    index === 0 ? { ...item, artwork } : item,
  ),
};

describe("Custom artwork", () => {
  it("uploads an SVG, shows it as an image, and supports Undo and Redo", async () => {
    fetchMock.mockResolvedValue(stored());
    const { draft, container, art } = open();
    const math = linesAuthoringJson(draft.revision.get().value);
    await userEvent.upload(screen.getByLabelText("Upload artwork file"), svg());

    await waitFor(() => expect(art()).toEqual(artwork));
    expect(screen.getByText("SVG · 64 × 48 px")).toBeVisible();
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(container.querySelector("svg")).toBeNull();
    expect(linesAuthoringJson(draft.revision.get().value)).toBe(math);

    act(draft.undo);
    expect(art()).toBeUndefined();
    expect(container.querySelector("img")).toBeNull();
    act(draft.redo);
    expect(art()).toEqual(artwork);
  });

  it("accepts a dropped file and shows progress", async () => {
    const finish = holdUpload();
    const { container, art } = open();
    fireEvent.drop(container.querySelector(".studio-asset-drop")!, {
      dataTransfer: { files: [svg()] },
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Uploading");
    expect(
      screen.getByRole("button", { name: "Upload artwork" }),
    ).toBeDisabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    finish();
    await waitFor(() => expect(art()).toEqual(artwork));
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
  });

  it("shows client and server rejections without editing the draft", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { draft } = open();
    const input = screen.getByLabelText("Upload artwork file");
    await user.upload(input, new File(["x"], "gem.gif", { type: "image/gif" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a PNG, WebP, or SVG image.",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    const message = "invalid SVG artwork: element <script> is not allowed";
    fetchMock.mockResolvedValue(
      Response.json(
        { error: { code: "asset_invalid_svg", message, path: null } },
        { status: 422 },
      ),
    );
    await user.upload(input, svg());
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(message),
    );
    expect(draft.history.get().labels).toHaveLength(1);
  });

  it("changes the fit and removes artwork without deleting the file", async () => {
    const user = userEvent.setup();
    const { draft, art } = open(decorated);
    expect(screen.getByRole("button", { name: "Contain" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Cover" }));
    expect(art()).toEqual({ ...artwork, fit: "cover" });

    await user.click(screen.getByRole("button", { name: "Remove artwork" }));
    expect(art()).toBeUndefined();
    expect(
      screen.queryByRole("group", { name: "Artwork fit" }),
    ).not.toBeInTheDocument();
    act(draft.undo);
    expect(art()).toEqual({ ...artwork, fit: "cover" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("explains that an unsaved game cannot upload but can still edit the icon", async () => {
    const { container, draft } = open(orchardLines, null);
    expect(
      screen.getByText("Save this game to upload custom symbol artwork."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Upload artwork" }),
    ).toBeDisabled();
    fireEvent.drop(container.querySelector(".studio-asset-drop")!, {
      dataTransfer: { files: [svg()] },
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByText("Symbol settings"));
    const icon = screen.getByLabelText("Icon or text");
    await user.clear(icon);
    await user.type(icon, "WILD");
    await user.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(draft.revision.get().value.symbols[0]?.icon).toBe("WILD");
  });

  it("keeps typed symbol settings when an upload finishes first", async () => {
    const finish = holdUpload();
    const user = userEvent.setup();
    const { draft, art } = open();
    await user.upload(screen.getByLabelText("Upload artwork file"), svg());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await user.click(screen.getByText("Symbol settings"));
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Ruby");
    finish();
    await flush();
    expect(art()).toBeUndefined();
    expect(name).toHaveValue("Ruby");

    await user.click(screen.getByRole("button", { name: "Apply changes" }));
    await waitFor(() => expect(art()).toEqual(artwork));
    expect(draft.revision.get().value.symbols[0]?.name).toBe("Ruby");
  });

  it("drops an upload when another saved game takes over the draft", async () => {
    const finish = holdUpload();
    const { setGame, art } = open();
    await userEvent.upload(screen.getByLabelText("Upload artwork file"), svg());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    setGame(OTHER);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    finish();
    await flush();
    expect(art()).toBeUndefined();
    expect(
      screen.getByRole("button", { name: "Upload artwork" }),
    ).toBeEnabled();
  });
});

describe("Disable or delete", () => {
  async function openSettings(
    value: LinesDraft,
    id: string,
    { pending = false } = {},
  ) {
    const user = userEvent.setup();
    const draft = createStudioDraft(value, decodeLinesDraft, "base");
    draft.select({ kind: "symbol", id });
    const openStage = vi.fn();
    render(
      <SymbolDetails
        draft={draft}
        stage="game"
        available={["game"]}
        inspect={() => undefined}
        openStage={openStage}
      />,
    );
    await user.click(screen.getByText("Symbol settings"));
    if (pending) act(() => draft.setPending(true));
    const section = (name = "Disable or delete") =>
      within(screen.getByRole("region", { name }));
    return { user, draft, section, openStage };
  }

  it("counts references with singulars", async () => {
    const [first = [], ...others] = orchardLines.strips;
    const { section } = await openSettings(
      {
        ...orchardLines,
        strips: [
          first,
          ...others.map((strip) =>
            strip.map((id) => (id === "seven" ? "cherry" : id)),
          ),
        ],
        awards: orchardLines.awards.filter(
          ({ symbolId, count }) => symbolId !== "seven" || count === 3,
        ),
      },
      "seven",
    );
    expect(
      section().getByText("1 reel stop · 1 award · 2 groups"),
    ).toBeVisible();
    expect(
      section().getByRole("button", { name: "Delete symbol" }),
    ).toBeEnabled();
    expect(section().getByRole("button", { name: "Disable" })).toBeEnabled();
  });

  it("says why before the designer starts, and links the buttons to it", async () => {
    const { user, draft, section, openStage } = await openSettings(
      orchardFreeSpins,
      "star",
    );
    const why =
      "Star starts Free Spins. Choose another trigger symbol before you disable or delete it.";
    expect(section().getByText(why)).toBeVisible();
    for (const name of ["Disable", "Delete symbol"]) {
      const button = section().getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(why);
    }
    expect(
      section().getByRole("button", { name: "Delete symbol" }),
    ).toHaveClass("button-danger");
    await user.click(section().getByRole("button", { name: "Open Features" }));
    expect(gameView(draft).get()).toBe("Features");
    expect(openStage).toHaveBeenCalledWith("game");
    expect(draft.revision.get().id).toBe(0);
  });

  it("switches to the mode that holds the blocker before opening the section", async () => {
    const override = orchardFreeSpins.modeOverrides!["free-spins"]!;
    const { user, draft, section } = await openSettings(
      {
        ...orchardFreeSpins,
        modeOverrides: {
          "free-spins": {
            ...override,
            winRules: {
              between: "sum",
              stack: "highest",
              wilds: [],
              multipliers: [],
              rules: [
                {
                  id: "ways",
                  kind: "ways",
                  direction: "left-to-right",
                  minimum: 3,
                  within: "sum",
                  exclusive: false,
                  overlap: true,
                  symbols: ["diamond"],
                  awards: [{ count: 3, amount: "500000" }],
                  priority: 0,
                },
              ],
            },
          },
        },
      },
      "diamond",
    );
    expect(
      section().getByText(
        "In Free Spins, a win rule uses Diamond. Remove it there before you disable or delete it.",
      ),
    ).toBeVisible();
    await user.click(section().getByRole("button", { name: "Open Win rules" }));
    expect(draft.mode.get()).toBe("free-spins");
    expect(gameView(draft).get()).toBe("Win Rules");
  });

  it("holds the fix button while an edit is pending", async () => {
    const { section } = await openSettings(orchardFreeSpins, "star", {
      pending: true,
    });
    expect(
      section().getByRole("button", { name: "Open Features" }),
    ).toBeDisabled();
  });

  it("offers no button when only another symbol can fix it", async () => {
    const { section } = await openSettings(
      {
        ...orchardLines,
        symbols: orchardLines.symbols.map((item) => ({
          ...item,
          enabled: item.id === "cherry",
        })),
      },
      "cherry",
    );
    expect(
      section().getByText(
        "Cherry is the only enabled symbol. Enable another symbol before you disable or delete it.",
      ),
    ).toBeVisible();
    expect(section().queryByRole("button", { name: /^Open/u })).toBeNull();
  });

  it("keeps Enable available for a disabled symbol", async () => {
    const { section } = await openSettings(
      {
        ...orchardLines,
        symbols: orchardLines.symbols.map((item) =>
          item.id === "seven" ? { ...item, enabled: false } : item,
        ),
        freeSpins: { symbolId: "seven" } as never,
      },
      "seven",
    );
    const region = section("Enable or delete");
    expect(region.getByRole("button", { name: "Enable" })).toBeEnabled();
    expect(
      region.getByRole("button", { name: "Delete symbol" }),
    ).toBeDisabled();
  });
});
