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
import { resetToasts, ToastHost } from "@slotbench/ui/toast";
import { StudioSavedGameIdProvider } from "../stage-kit/saved-game-id";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { orchardLines } from "../model/lines-starter";
import { payKey } from "../model/paytable-model";
import { findOnReel } from "../model/reel-viewing";
import { SymbolsLibrary } from "./symbols-library";
import { themePresets } from "../model/theme-kit";

const GAME = "11111111-1111-4111-8111-111111111111";
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const assetBytes = 131_072;

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  resetToasts();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function item(assetId: string, inUse: boolean) {
  return {
    assetId,
    mimeType: "image/png",
    width: 32,
    height: 32,
    bytes: assetBytes,
    createdAt: 1_700_000_000,
    url: `/api/games/${GAME}/assets/${assetId}`,
    inUse,
  };
}

function list(assets: ReturnType<typeof item>[]) {
  return Response.json({
    assets,
    gameCount: assets.length,
    gameBytes: assets.length * assetBytes,
    accountCount: assets.length,
    accountBytes: assets.length * assetBytes,
    limits: {
      maxAssetBytes: 262_144,
      maxAssetDimension: 1024,
      maxGameAssets: 32,
      maxGameAssetBytes: 4_194_304,
      maxAccountAssets: 256,
      maxAccountAssetBytes: 33_554_432,
    },
  });
}

function open({
  initial = orchardLines,
  gameId,
}: { initial?: unknown; gameId?: string } = {}) {
  const draft = createStudioDraft(
    decodeLinesDraft(initial),
    decodeLinesDraft,
    "base",
  );
  gameView(draft).set("Theme");
  const props = {
    draft,
    stage: "game",
    available: ["game"],
    inspect: draft.select,
    openStage: () => undefined,
  } as const;
  const view = render(
    <StudioSavedGameIdProvider gameId={gameId}>
      <SymbolsLibrary {...props} />
      <ToastHost />
    </StudioSavedGameIdProvider>,
  );
  return {
    draft,
    container: view.container,
    kit: () => draft.revision.get().value.themeKit,
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("ThemeKitPanel", () => {
  it("applies presets without changing the math, and undoes them", async () => {
    const user = userEvent.setup();
    const { draft, kit } = open();
    const math = linesAuthoringJson(draft.revision.get().value);
    expect(kit()).toBeUndefined();
    expect(button("Studio Slate")).toHaveAttribute("aria-pressed", "true");
    expect(button("Reset to Studio Slate")).toBeDisabled();

    await user.click(button("Obsidian Gold"));
    expect(kit()).toEqual(themePresets["obsidian-gold"]);
    expect(button("Obsidian Gold")).toHaveAttribute("aria-pressed", "true");
    const preview = screen.getByRole("img", {
      name: "Obsidian Gold theme preview",
    });
    expect(preview.style.getPropertyValue("--tk-accent")).toBe("#e8b954");
    expect(preview.querySelectorAll(".studio-symbol-glyph")).toHaveLength(15);
    expect(linesAuthoringJson(draft.revision.get().value)).toBe(math);

    await user.click(button("Reset to Studio Slate"));
    expect(kit()).toBeUndefined();
    act(draft.undo);
    expect(kit()?.presetId).toBe("obsidian-gold");
    act(draft.undo);
    expect(kit()).toBeUndefined();
    act(draft.redo);
    expect(kit()?.presetId).toBe("obsidian-gold");
  });

  it("switches to Custom when a token is tweaked", async () => {
    const user = userEvent.setup();
    const { kit } = open();
    await user.click(button("Neon Arcade"));
    await user.click(screen.getByRole("radio", { name: "Pill" }));
    await user.click(screen.getByRole("radio", { name: "Glass" }));
    await user.click(screen.getByRole("radio", { name: "Cover" }));
    expect(kit()).toEqual({
      ...themePresets["neon-arcade"],
      presetId: "custom",
      symbolFrame: "pill",
      badgeStyle: "glass",
      defaultArtworkFit: "cover",
    });
    expect(button("Custom")).toHaveAttribute("aria-pressed", "true");
  });

  it("edits a color by hex and ignores incomplete input", async () => {
    const user = userEvent.setup();
    const { draft, kit } = open();
    const hex = screen.getByLabelText("Accent hex");
    await user.clear(hex);
    await user.type(hex, "#FF00");
    expect(hex).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Enter # and six digits, such as #22e5ff."),
    ).toBeVisible();
    expect(kit()).toBeUndefined();
    await user.type(hex, "Aa");
    expect(kit()).toMatchObject({
      presetId: "custom",
      palette: { accentColor: "#ff00aa" },
    });
    expect(hex).toHaveValue("#ff00aa");
    expect(hex).toHaveAttribute("aria-invalid", "false");
    expect(draft.history.get().labels).toHaveLength(2);

    await user.clear(hex);
    await user.tab();
    expect(hex).toHaveValue("#ff00aa");
  });

  it("records one color picker drag as one undo step", async () => {
    const { draft, kit } = open();
    await userEvent.click(button(/^Win (glow|Glow)/u));
    const picker = screen.getByLabelText("Win glow color");
    for (const value of ["#111111", "#222222", "#333333"])
      fireEvent.input(picker, { target: { value } });
    act(() => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(kit()?.palette.winGlowColor).toBe("#333333");
    expect(draft.history.get().labels).toHaveLength(2);
    act(draft.undo);
    expect(kit()).toBeUndefined();
  });

  it("keeps presets available but not logo uploads before the first save", async () => {
    const user = userEvent.setup();
    const { kit } = open();
    await user.click(button(/^Game logo/u));
    expect(
      screen.getByText("Save this game to upload a game logo."),
    ).toBeVisible();
    expect(button("Upload logo")).toBeDisabled();
    await user.click(button("Crimson Royal"));
    expect(kit()?.presetId).toBe("crimson-royal");
  });

  it("uploads a logo, keeps it across presets, and removes it undoably", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_url, init) =>
      Promise.resolve(
        init?.method === "POST"
          ? Response.json({
              assetId: B,
              mimeType: "image/png",
              width: 200,
              height: 50,
              bytes: 4,
              url: `/api/games/${GAME}/assets/${B}`,
            })
          : list([]),
      ),
    );
    const { draft, kit, container } = open({ gameId: GAME });
    await user.click(button(/^Game logo/u));
    await user.upload(
      screen.getByLabelText("Upload logo file"),
      new File(["logo"], "logo.png", { type: "image/png" }),
    );
    await waitFor(() => expect(kit()?.logoAssetId).toBe(B));
    expect(container.querySelector(".studio-game-logo")).toHaveAttribute(
      "src",
      `/api/games/${GAME}/assets/${B}`,
    );
    await user.click(button("Emerald Velvet"));
    expect(kit()).toEqual({
      ...themePresets["emerald-velvet"],
      logoAssetId: B,
    });
    await user.click(button("Remove logo"));
    expect(kit()).toEqual(themePresets["emerald-velvet"]);
    act(draft.undo);
    expect(kit()?.logoAssetId).toBe(B);
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE"),
    ).toBe(false);
  });

  it("themes the Overview and shows its logo", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(list([])));
    const user = userEvent.setup();
    const { container } = open({
      gameId: GAME,
      initial: {
        ...orchardLines,
        themeKit: { ...themePresets["arctic-crystal"], logoAssetId: B },
      },
    });
    await user.click(button("Overview"));
    const card = container.querySelector<HTMLElement>(".studio-overview-card")!;
    expect(card).toHaveAttribute("data-symbol-frame", "pill");
    expect(card.style.getPropertyValue("--tk-cell-bg")).toBe("#142433");
    expect(card.querySelector(".studio-game-logo")).not.toBeNull();
  });
});

describe("ThemeKitInspector", () => {
  it("stays on the Theme tab whatever is selected", () => {
    const { draft } = open();
    const award = orchardLines.awards[0]!;
    const stop = findOnReel(draft, award.symbolId);
    expect(stop).toBeTruthy();
    for (const selection of [
      { kind: "symbol", id: award.symbolId },
      { kind: "paytable", id: payKey(award) },
      stop!,
    ]) {
      act(() => draft.select(selection));
      expect(screen.getByRole("heading", { name: "Accent" })).toBeVisible();
    }
    expect(screen.getByText("The theme never changes the math.")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the selection when the Theme tab opens", async () => {
    const user = userEvent.setup();
    const { draft } = open();
    await user.click(button("Paytable"));
    const award = orchardLines.awards[0]!;
    const selection = { kind: "paytable", id: payKey(award) };
    act(() => draft.select(selection));
    await user.click(button("Theme"));
    expect(draft.selection.get()).toEqual(selection);
  });

  it("shows usage and deletes only artwork nothing uses", async () => {
    const user = userEvent.setup();
    let assets = [item(A, false), item(B, true), item(C, false)];
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === "DELETE") {
        assets = assets.filter(
          ({ assetId }) => !(url as string).endsWith(assetId),
        );
        return Promise.resolve(Response.json({ deleted: true }));
      }
      return Promise.resolve(list(assets));
    });
    // This tab's draft uses C although the saved draft does not use it yet.
    open({
      gameId: GAME,
      initial: {
        ...orchardLines,
        themeKit: { ...themePresets["obsidian-gold"], logoAssetId: C },
      },
    });
    await user.click(button(/^Game logo/u));
    expect(
      await screen.findByText("3 / 32 assets · 0.38 / 4 MiB"),
    ).toBeVisible();
    const unused = screen.getByRole("list", { name: "Unused artwork" });
    expect(within(unused).getAllByRole("listitem")).toHaveLength(1);

    await user.click(button(/Delete unused asset PNG 32 × 32, aaaaaaaa/u));
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE"),
    ).toBe(false);
    await user.click(button("Cancel"));
    expect(within(unused).getAllByRole("listitem")).toHaveLength(1);
    await user.click(button(/Delete unused asset PNG 32 × 32, aaaaaaaa/u));
    await user.click(button("Delete artwork"));
    expect(
      await screen.findByText("2 / 32 assets · 0.25 / 4 MiB"),
    ).toBeVisible();
    expect(screen.getByText("No unused artwork.")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/games/${GAME}/assets/${A}`,
      expect.objectContaining({
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    );
  });

  it("reloads storage after a delete while the draft has unsaved edits", async () => {
    const user = userEvent.setup();
    let assets = [item(A, false), item(B, true)];
    fetchMock.mockImplementation((_url, init) => {
      if (init?.method === "DELETE") {
        assets = [item(B, true)];
        return Promise.resolve(Response.json({ deleted: true }));
      }
      return Promise.resolve(list(assets));
    });
    const { draft } = open({ gameId: GAME });
    await user.click(button(/^Game logo/u));
    await screen.findByText("2 / 32 assets · 0.25 / 4 MiB");
    await user.click(button("Neon Arcade"));
    expect(draft.dirty.get()).toBe(true);

    await user.click(button(/^Delete unused asset/u));
    await user.click(button("Delete artwork"));
    expect(
      await screen.findByText("1 / 32 assets · 0.13 / 4 MiB"),
    ).toBeVisible();
    expect(screen.getByText("No unused artwork.")).toBeVisible();
    expect(draft.dirty.get()).toBe(true);
  });

  it("refreshes storage on request while the draft has unsaved edits", async () => {
    const user = userEvent.setup();
    let assets = [item(A, false)];
    fetchMock.mockImplementation((_url, init) =>
      Promise.resolve(
        init?.method === "DELETE"
          ? Response.json(
              {
                error: { code: "asset_in_use", message: "In use.", path: null },
              },
              { status: 409 },
            )
          : list(assets),
      ),
    );
    const { draft } = open({ gameId: GAME });
    await user.click(button(/^Game logo/u));
    await screen.findByText("1 / 32 assets · 0.13 / 4 MiB");
    await user.click(button("Neon Arcade"));
    await user.click(button(/^Delete unused asset/u));
    await user.click(button("Delete artwork"));
    await screen.findByRole("alert");
    await user.click(button("Cancel"));

    assets = [item(A, true), item(B, false), item(C, true)];
    await user.click(button("Refresh artwork storage"));
    expect(
      await screen.findByText("3 / 32 assets · 0.38 / 4 MiB"),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button(/^Delete unused asset PNG 32 × 32, bbbbbbbb/u)).toBeVisible();
    expect(draft.dirty.get()).toBe(true);
  });

  it("finishes a reload when an edit lands during it, and reloads after a save", async () => {
    const user = userEvent.setup();
    const lists = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method !== "DELETE");
    let respond: ((response: Response) => void) | undefined;
    let reloading = false;
    fetchMock.mockImplementation((_url, init) => {
      if (init?.method === "DELETE") {
        reloading = true;
        return Promise.resolve(Response.json({ deleted: true }));
      }
      if (!reloading) return Promise.resolve(list([item(A, false)]));
      reloading = false;
      return new Promise((resolve, reject) => {
        respond = resolve;
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    });
    const { draft } = open({ gameId: GAME });
    await user.click(button(/^Game logo/u));
    await user.click(
      await screen.findByRole("button", { name: /^Delete unused asset/u }),
    );
    await user.click(button("Delete artwork"));
    await waitFor(() => expect(respond).toBeDefined());
    await user.click(button("Neon Arcade"));
    const beforeSave = lists().length;
    act(() => respond?.(list([])));
    expect(await screen.findByText("0 / 32 assets · 0 / 4 MiB")).toBeVisible();

    await user.click(button("Crimson Royal"));
    expect(lists()).toHaveLength(beforeSave);
    act(() => draft.markSaved(draft.revision.get().value));
    expect(
      await screen.findByText("1 / 32 assets · 0.13 / 4 MiB"),
    ).toBeVisible();
    expect(lists()).toHaveLength(beforeSave + 1);
  });

  it("explains a delete that the server refuses", async () => {
    const user = userEvent.setup();
    const message =
      "Remove this asset from the draft and named revisions before deleting it.";
    fetchMock.mockImplementation((_url, init) =>
      Promise.resolve(
        init?.method === "DELETE"
          ? Response.json(
              { error: { code: "asset_in_use", message, path: null } },
              { status: 409 },
            )
          : list([item(A, false)]),
      ),
    );
    open({ gameId: GAME });
    await user.click(button(/^Game logo/u));
    await user.click(await screen.findByRole("button", { name: /^Delete/u }));
    await user.click(button("Delete artwork"));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });
});

it("offers Undo for theme reset and leaves later changes alone", async () => {
  const user = userEvent.setup();
  const { kit } = open();
  await user.click(button("Obsidian Gold"));
  await user.click(button("Reset to Studio Slate"));
  expect(screen.getByText("Theme reset to Studio Slate")).toBeVisible();
  await user.click(button("Undo"));
  expect(kit()?.presetId).toBe("obsidian-gold");

  await user.click(button("Reset to Studio Slate"));
  await user.click(button("Neon Arcade"));
  await user.click(button("Undo"));
  expect(kit()?.presetId).toBe("neon-arcade");
});
