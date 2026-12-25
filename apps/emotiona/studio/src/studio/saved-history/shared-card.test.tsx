import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { GamesError } from "../../games/client";
import type { Client } from "./helpers";
import { SharedCard, useSharedRevision } from "./shared-card";

const GAME = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";
const shared = {
  id: REVISION,
  name: "v2",
  shared: true,
  game: { title: "Orchard Spins", owner: "studio-member" },
};

function setup(
  revision: ReturnType<typeof vi.fn>,
  copy = vi.fn().mockResolvedValue("copy"),
) {
  window.history.replaceState(
    null,
    "",
    `/?studio-share=${GAME}&revision=${REVISION}&keep=1`,
  );
  const saved = { id: "copy" };
  const client = {
    revision,
    copy,
    load: vi.fn().mockResolvedValue(saved),
  } as unknown as Client;
  const open = vi.fn();
  const turn = new AbortController().signal;
  function Home() {
    return (
      <SharedCard
        client={client}
        shared={useSharedRevision(client)}
        disabled={false}
        onOpening={() => turn}
        open={open}
        onCopied={() => {}}
      />
    );
  }
  render(<Home />);
  return { user: userEvent.setup(), open, saved, turn, copy };
}

afterEach(() => window.history.replaceState(null, "", "/"));

it("names the game, revision and owner, and titles the copy after the game", async () => {
  const { user, open, saved, turn, copy } = setup(
    vi.fn().mockResolvedValue(shared),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading the shared game",
  );
  expect(
    await screen.findByRole("region", { name: "Orchard Spins" }),
  ).toHaveTextContent(
    "Revision “v2” · from studio-memberIncludes the design and artwork. Results are not included.",
  );
  await user.click(screen.getByRole("button", { name: "Copy to your games" }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(saved, turn));
  expect(copy).toHaveBeenCalledWith(
    GAME,
    REVISION,
    "Orchard Spins",
    expect.any(String),
  );
  expect(window.location.search).toBe("?keep=1");
});

it("shows an earlier share's revision name alone", async () => {
  const { user, copy } = setup(
    vi.fn().mockResolvedValue({ ...shared, game: undefined }),
  );
  const card = await screen.findByRole("region", { name: "Revision “v2”" });
  expect(card).not.toHaveTextContent("from");
  await user.click(screen.getByRole("button", { name: "Copy to your games" }));
  expect(copy.mock.calls[0]?.[2]).toBe("v2");
});

it.each([
  [
    "a 404",
    vi.fn().mockRejectedValue(new GamesError("game_not_found", "Gone", 404)),
  ],
  [
    "the owner's unshared revision",
    vi.fn().mockResolvedValue({ ...shared, shared: false }),
  ],
])("says %s no longer works until it is dismissed", async (_, revision) => {
  const { user } = setup(revision);
  expect(
    await screen.findByText("This shared link no longer works"),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText("This shared link no longer works")).toBeNull();
  expect(window.location.search).toBe("?keep=1");
});

it("retries a failed read, and repeats a failed copy with the same request", async () => {
  const copy = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValue("copy");
  const { user, open } = setup(
    vi
      .fn()
      .mockRejectedValueOnce(new GamesError("internal", "Down", 500))
      .mockResolvedValue(shared),
    copy,
  );
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  const button = await screen.findByRole("button", {
    name: "Copy to your games",
  });
  await user.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Lost response");
  await user.click(button);
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(copy.mock.calls[1]).toEqual(copy.mock.calls[0]);
});
