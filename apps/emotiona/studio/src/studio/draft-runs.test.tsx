import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { LinesDraft } from "../model/lines-draft";
import { useTrackRun } from "../runs/draft-runs";
import type { LinkRuns, TrackRun } from "../runs/draft-runs";
import { loadOnDemandCode } from "../tour/test-helpers";
import { StudioHost } from "./host";
import type { PreviewHistoryProps, PreviewPersistence } from "./host";
import { studioRegistry } from "./production";
import { createPreviewPersistence } from "./saved-history";

const game = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const first = "1".repeat(32);
const second = "2".repeat(32);
const message =
  "Saved, but some results are not attached to this game yet. Studio will keep trying.";

let track: TrackRun;
let history: PreviewHistoryProps<LinesDraft>;

const registry: typeof studioRegistry = {
  ...studioRegistry,
  editors: {
    ...studioRegistry.editors,
    game: {
      requires: [],
      View: () => {
        track = useTrackRun();
        return <p>Game editor</p>;
      },
    },
  },
};

const linkAll = vi.fn<LinkRuns>((_game, ids) =>
  Promise.resolve(new Map(ids.map((id) => [id, "linked" as const]))),
);

function persistence(linkRuns: LinkRuns): PreviewPersistence<LinesDraft> {
  return {
    load: () => Promise.reject(new Error("unused")),
    accessDenied: () => false,
    linkRuns,
    Chooser: () => null,
    History: (props) => {
      history = props;
      return null;
    },
  };
}

const save = (version = 1) =>
  act(() =>
    history.attach({
      id: game,
      title: "Saved",
      version,
      value: history.draft.revision.get().value,
    }),
  );

const submit = (id: string) => act(() => track(id, () => Promise.resolve()));

async function open(linkRuns: LinkRuns) {
  const user = userEvent.setup();
  render(
    <StudioHost
      registry={registry}
      viewer="owner"
      persistence={persistence(linkRuns)}
    />,
  );
  await user.click(screen.getByRole("button", { name: "New game" }));
  await user.click(screen.getByRole("button", { name: "Create draft" }));
  await screen.findByText("Game editor");
  return user;
}

beforeAll(loadOnDemandCode, 60_000);
beforeEach(() => {
  linkAll.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("links every run made before the first save that succeeds", async () => {
  await open(linkAll);
  await submit(first);
  // A save that fails attaches nothing, and the member searches again.
  await submit(second);
  expect(linkAll).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(linkAll).toHaveBeenCalledTimes(1));
  expect(linkAll.mock.calls[0]?.slice(0, 2)).toEqual([game, [first, second]]);
  save(2);
  await submit(second);
  await waitFor(() => expect(linkAll).toHaveBeenCalledTimes(2));
});

it("drops the list when the draft closes before its first save", async () => {
  const user = await open(linkAll);
  await submit(first);
  await user.click(screen.getByRole("button", { name: /Studio home/u }));
  await user.click(await screen.findByRole("button", { name: "Reopen draft" }));
  await screen.findByText("Game editor");
  await submit(second);
  save();
  await waitFor(() => expect(linkAll).toHaveBeenCalledTimes(1));
  expect(linkAll.mock.calls[0]?.[1]).toEqual([second]);
});

it("says so after three failures and keeps trying", async () => {
  const link = vi.fn<LinkRuns>().mockRejectedValue(new Error("unknown action"));
  await open(link);
  await submit(first);
  vi.useFakeTimers();
  save();
  await act(() => vi.advanceTimersByTimeAsync(5_999));
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByText(message)).toBeInTheDocument();
  link.mockImplementation(linkAll);
  await act(() => vi.advanceTimersByTimeAsync(8_000));
  expect(link).toHaveBeenCalledTimes(4);
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

it("tries again when a save shows an archived game was restored", async () => {
  const link = vi.fn<LinkRuns>().mockResolvedValue("archived");
  await open(link);
  await submit(first);
  save();
  await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
  save(2);
  await waitFor(() => expect(link).toHaveBeenCalledTimes(2));
});

it.each([
  { code: "game_archived", status: 409, answer: "archived" },
  { code: "game_not_found", status: 404, answer: "deleted" },
  // An older server doesn't know the action.
  { code: "invalid_game_request", status: 400, answer: undefined },
])("reads $code as $answer", async ({ code, status, answer }) => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) =>
      Promise.resolve(
        path === "/api/auth/me"
          ? Response.json({ username: "owner", role: "member" })
          : init?.method === "POST"
            ? Response.json(
                { error: { code, message: "No", path: null } },
                { status },
              )
            : Response.json({ version: 1, context: "a".repeat(43) }),
      ),
    ),
  );
  const { linkRuns } = createPreviewPersistence("owner");
  const result = linkRuns!(game, [first], new AbortController().signal);
  if (answer) await expect(result).resolves.toBe(answer);
  else await expect(result).rejects.toMatchObject({ code });
});
