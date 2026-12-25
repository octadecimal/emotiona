import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ShareDialog } from "./share-dialog";
import { ShareDialogOnDemand, shareDialog } from "./share-on-demand";

afterEach(() => vi.restoreAllMocks());

const ignore = () => undefined;
const share: ComponentProps<typeof ShareDialog>["share"] = {
  view: "form",
  game: undefined,
  revisions: [],
  linked: undefined,
  progress: undefined,
  error: "",
  busy: false,
  name: "v1",
  setName: ignore,
  submit: ignore,
  retry: ignore,
  reload: ignore,
  showNames: ignore,
  stopSharing: ignore,
  chooseVersion: ignore,
  askPrivate: ignore,
  cancelPrivate: ignore,
  makePrivate: ignore,
};

function setup() {
  const props = {
    share,
    block: undefined,
    title: "My Slot",
    gameId: undefined,
    owner: "ada",
    matching: undefined,
    unsaved: false,
    onClose: vi.fn(),
    onUnblock: () => Promise.resolve(""),
    restoreFocus: vi.fn(),
  };
  return { props, ...render(<ShareDialogOnDemand {...props} />) };
}

it("offers another try when its code fails to load, then opens", async () => {
  vi.spyOn(shareDialog, "loaded").mockReturnValue(undefined);
  vi.spyOn(shareDialog, "load").mockRejectedValueOnce(new Error("offline"));
  vi.spyOn(console, "error").mockImplementation(ignore);
  const user = userEvent.setup();
  const { props } = setup();
  expect(within(screen.getByRole("dialog")).getByRole("status")).toBeVisible();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Sharing couldn’t load.",
  );

  await user.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByLabelText("Revision name")).toHaveValue("v1");
  await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
  expect(props.restoreFocus).not.toHaveBeenCalled();
});

it("returns focus when closed before its code loads", async () => {
  vi.spyOn(shareDialog, "loaded").mockReturnValue(undefined);
  vi.spyOn(shareDialog, "load").mockReturnValue(new Promise(ignore));
  const { props, unmount } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(props.onClose).toHaveBeenCalledOnce();
  unmount();
  await waitFor(() => expect(props.restoreFocus).toHaveBeenCalledOnce());
});
