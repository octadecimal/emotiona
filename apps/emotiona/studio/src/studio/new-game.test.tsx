import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import { StudioHost } from "./host";
import type { PreviewPersistence } from "./host";
import type { LinesDraft } from "../model/lines-draft";
import type { SavedDraft } from "../games/revision-client";
import { studioRegistry } from "./production";
import { loadOnDemandCode } from "../tour/test-helpers";

beforeAll(loadOnDemandCode, 60_000);
afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

const desktop = () =>
  vi.spyOn(window, "matchMedia").mockImplementation(
    (media) =>
      ({
        matches: media.includes("min-width"),
        media,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );

async function openChooser(viewer: string) {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer={viewer} />);
  await user.click(screen.getByRole("button", { name: "New game" }));
  const dialog = screen.getByRole("dialog", { name: "New game" });
  const field = within(dialog).getByRole<HTMLInputElement>("textbox", {
    name: "Game name",
  });
  return { user, dialog, field };
}

const sourceName = () =>
  document.querySelector(".studio-shell-gsw-name")?.textContent;

it("offers every starting point and a selected, suggested name", async () => {
  desktop();
  const { dialog, field } = await openChooser("chooser-default");
  const radios = within(dialog).getAllByRole<HTMLInputElement>("radio");
  expect(radios.map((radio) => radio.value)).toEqual([
    "orchard-lines",
    "orchard-free-spins",
    "pocket-lines",
    "pocket-free-spins",
    "solar-ways",
    "cascade-temple",
    "prism-clusters",
    "vault-hold-spin",
    "minimal",
  ]);
  expect(radios[0]).toBeChecked();
  expect(field).toHaveValue("Orchard Lines");
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, 13]);
  expect(field).toHaveAttribute("maxlength", "80");
});

it("lets the name follow the choice until one is typed", async () => {
  const { user, dialog, field } = await openChooser("chooser-follow");
  await user.click(
    within(dialog).getByRole("radio", { name: /Minimal game/u }),
  );
  expect(field).toHaveValue("Untitled game");
  await user.clear(field);
  await user.type(field, "Mine");
  await user.click(within(dialog).getByRole("radio", { name: /243 Ways/u }));
  expect(field).toHaveValue("Mine");
});

it("rejects a blank name and keeps focus in the field", async () => {
  const { user, field } = await openChooser("chooser-blank");
  await user.clear(field);
  await user.type(field, "   ");
  await user.click(screen.getByRole("button", { name: "Create draft" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter a name of up to 80 characters.",
  );
  expect(field).toHaveFocus();
  expect(field).toHaveAccessibleDescription(
    "Enter a name of up to 80 characters.",
  );
  expect(screen.getByRole("dialog", { name: "New game" })).toBeVisible();
  await user.type(field, "a");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("creates nothing on cancel or Escape and returns focus to New game", async () => {
  const { user, field } = await openChooser("chooser-cancel");
  await user.type(field, "Discarded");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  const opener = screen.getByRole("button", { name: "New game" });
  await waitFor(() => expect(opener).toHaveFocus());
  await user.click(opener);
  expect(screen.getByRole("textbox", { name: "Game name" })).toHaveValue(
    "Orchard Lines",
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reopen draft" })).toBeNull();
});

it("opens the chosen start under its name and keeps it on reopen", async () => {
  const { user, dialog, field } = await openChooser("chooser-create");
  await user.click(
    within(dialog).getByRole("radio", { name: /Minimal game/u }),
  );
  await user.clear(field);
  await user.type(field, "  My game  ");
  await user.click(screen.getByRole("button", { name: "Create draft" }));
  expect(
    await screen.findByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
  expect(sourceName()).toBe("My game");
  window.history.back();
  await user.click(await screen.findByRole("button", { name: "Reopen draft" }));
  expect(sourceName()).toBe("My game");
});

it("stays open when a saved game chosen before it finishes loading", async () => {
  let openSaved: (saved: SavedDraft<LinesDraft>) => void = () => undefined;
  const persistence: PreviewPersistence<LinesDraft> = {
    load: () => Promise.reject(new Error("unused")),
    accessDenied: () => false,
    Chooser: ({ onOpening, open }) => (
      <button
        type="button"
        onClick={(event) => {
          const turn = onOpening(event.currentTarget);
          openSaved = (saved) => open(saved, turn);
        }}
      >
        Open saved game
      </button>
    ),
    History: () => null,
  };
  const user = userEvent.setup();
  render(
    <StudioHost
      registry={studioRegistry}
      viewer="chooser-saved"
      persistence={persistence}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Open saved game" }));
  await user.click(screen.getByRole("button", { name: "New game" }));
  act(() =>
    openSaved({
      id: "saved",
      title: "Saved game",
      value: studioRegistry.decode(studioRegistry.blankSource?.input()),
    } as SavedDraft<LinesDraft>),
  );
  expect(screen.getByRole("dialog", { name: "New game" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("heading", { name: "Your games" })).toBeVisible();
});

it.each(
  studioRegistry.sources
    .slice(1)
    .map((source) => [source.id, source.name] as const),
)("opens %s as a draft under its suggested name", async (id, name) => {
  const { user, dialog } = await openChooser(`chooser-source-${id}`);
  const radio = within(dialog)
    .getAllByRole<HTMLInputElement>("radio")
    .find(({ value }) => value === id);
  expect(radio).toBeDefined();
  await user.click(radio!);
  await user.click(screen.getByRole("button", { name: "Create draft" }));
  expect(
    await screen.findByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
  expect(sourceName()).toBe(name);
});

it("builds the Minimal game from one payline and no features", () => {
  const source = studioRegistry.blankSource;
  const draft = studioRegistry.decode(source?.input());
  expect(draft.symbols.filter(({ enabled }) => enabled)).toHaveLength(6);
  expect(draft.lines).toHaveLength(1);
  expect(draft.strips).toHaveLength(5);
  expect(draft.freeSpins).toBeUndefined();
  expect(studioRegistry.modes(draft).map(({ id }) => id)).toEqual(["base"]);
});

it("plans a 96% return from outcomes that one payline earns often", () => {
  const draft = studioRegistry.decode(studioRegistry.blankSource?.input());
  const plan = buildAllocationLedger(draft.targets);
  expect(plan.unresolved.numerator).toBe(0n);
  expect(plan.contribution).toEqual({ numerator: 24n, denominator: 25n });
  expect(
    plan.ranges.flatMap((range) => range.exacts.map(({ payout }) => payout)),
  ).toEqual([100_000n, 200_000n, 500_000n, 1_000_000n, 2_000_000n]);
  expect(draft.targets.zero.share.value).toEqual({
    numerator: 7n,
    denominator: 20n,
  });
});
