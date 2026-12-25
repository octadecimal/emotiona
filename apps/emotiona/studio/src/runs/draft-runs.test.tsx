import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerationRequestError } from "./client";
import { createDraftRuns, unlinkedRunsKey } from "./draft-runs";
import type { LinkAnswer, LinkResult, LinkRuns } from "./draft-runs";

const owner = "owner";
const game = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherGame = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const run = (value: number) => value.toString(16).padStart(32, "0");
const stored = (gameId = game) =>
  localStorage.getItem(unlinkedRunsKey(owner, gameId));

/** A server that holds `known` runs and records what it was sent. */
function server(...known: string[]) {
  const runs = new Map<string, LinkResult>(known.map((id) => [id, "linked"]));
  const sent: { gameId: string; ids: readonly string[] }[] = [];
  const send = vi.fn<LinkRuns>((gameId, ids) => {
    sent.push({ gameId, ids });
    return Promise.resolve(
      new Map(ids.map((id) => [id, runs.get(id) ?? "notFound"] as const)),
    );
  });
  return { runs, sent, send };
}

function submission() {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { work: () => done, finish, fail };
}

const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("listing a draft's runs", () => {
  it("links submitted runs and the runs derived from them, and no others", async () => {
    const draft = createDraftRuns();
    const { sent, send } = server(run(1), run(2), run(3));
    await draft.track(run(1), () => Promise.resolve());
    await draft.track(run(2), () => Promise.resolve(), run(1));
    await draft.track(run(3), () => Promise.resolve(), run(2));
    // Extends a run this draft only selected.
    await draft.track(run(4), () => Promise.resolve(), run(9));
    draft.claim(owner, game, send);
    await settled();
    expect(sent).toEqual([{ gameId: game, ids: [run(1), run(2), run(3)] }]);
    expect(draft.linked.get()).toBe(1);
    expect(stored()).toBeNull();
  });

  it("sends nothing for a draft without runs", async () => {
    const { send } = server();
    createDraftRuns().claim(owner, game, send);
    await settled();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps an unsettled run until its submission arrives", async () => {
    const draft = createDraftRuns();
    const { runs, sent, send } = server();
    const { work, finish } = submission();
    void draft.track(run(1), work);
    draft.claim(owner, game, send);
    await vi.advanceTimersByTimeAsync(600_000);
    // Waiting is not a failure, so nothing is resent meanwhile.
    expect(sent).toHaveLength(1);
    expect(stored()).toBe(JSON.stringify({ [run(1)]: false }));
    expect(draft.stuck.get()).toBe(false);
    runs.set(run(1), "linked");
    finish();
    await settled();
    expect(sent).toHaveLength(2);
    expect(draft.linked.get()).toBe(1);
    expect(stored()).toBeNull();
  });

  it("sends a run again when it settles during an attempt", async () => {
    const draft = createDraftRuns();
    const { work, finish } = submission();
    void draft.track(run(1), work);
    const answers: ((answer: LinkAnswer) => void)[] = [];
    const send = vi.fn<LinkRuns>(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    draft.claim(owner, game, send);
    finish();
    await settled();
    answers[0]?.(new Map([[run(1), "notFound"]]));
    await settled();
    expect(send).toHaveBeenCalledTimes(2);
    answers[1]?.(new Map([[run(1), "linked"]]));
    await settled();
    expect(draft.linked.get()).toBe(1);
    expect(stored()).toBeNull();
  });

  it("drops refused runs, and a run whose submission the server turned down", async () => {
    const draft = createDraftRuns();
    const { runs, send } = server();
    runs.set(run(1), "refused");
    await draft.track(run(1), () => Promise.resolve());
    const refused = new GenerationRequestError(422, "No");
    await expect(
      draft.track(run(2), () => Promise.reject(refused)),
    ).rejects.toBe(refused);
    draft.claim(owner, game, send);
    await settled();
    expect(stored()).toBe(JSON.stringify({ [run(2)]: false }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(draft.linked.get()).toBe(0);
    expect(stored()).toBeNull();
  });

  it("waits for a submission that ended without an answer", async () => {
    const draft = createDraftRuns();
    const { runs, sent, send } = server();
    await expect(
      draft.track(run(1), () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
    draft.claim(owner, game, send);
    await settled();
    expect(stored()).not.toBeNull();
    runs.set(run(1), "linked");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(2);
    expect(draft.linked.get()).toBe(1);
  });

  it("still links runs a sweep submits after the save", async () => {
    const draft = createDraftRuns();
    const { sent, send } = server(run(1), run(2));
    await draft.track(run(1), () => Promise.resolve());
    draft.claim(owner, game, send);
    await settled();
    await draft.track(run(2), () => Promise.resolve());
    await settled();
    expect(sent.map(({ ids }) => ids)).toEqual([[run(1)], [run(2)]]);
  });

  it("splits a longer list into requests the server accepts", async () => {
    const draft = createDraftRuns();
    const ids = Array.from({ length: 65 }, (_, index) => run(index + 1));
    const { sent, send } = server(...ids);
    for (const id of ids) await draft.track(id, () => Promise.resolve());
    draft.claim(owner, game, send);
    await settled();
    expect(sent.map(({ ids }) => ids.length)).toEqual([64, 1]);
  });
});

describe("when linking fails", () => {
  async function listed(...ids: string[]) {
    const draft = createDraftRuns();
    for (const id of ids) await draft.track(id, () => Promise.resolve());
    return draft;
  }

  it("retries with growing delays and reports the third failure once", async () => {
    const draft = await listed(run(1));
    const { send } = server(run(1));
    send.mockRejectedValue(new Error("unknown action"));
    draft.claim(owner, game, send);
    await settled();
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(send).toHaveBeenCalledTimes(2);
    expect(draft.stuck.get()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(3);
    expect(draft.stuck.get()).toBe(true);
    draft.dismiss();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(draft.stuck.get()).toBe(false);
    // Never waits longer than a minute.
    await vi.advanceTimersByTimeAsync(600_000);
    const calls = send.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(calls + 1);
    expect(stored()).toBe(JSON.stringify({ [run(1)]: true }));
  });

  it("clears the alert once the runs are linked", async () => {
    const draft = await listed(run(1));
    const { send } = server(run(1));
    for (let failure = 0; failure < 3; failure += 1)
      send.mockRejectedValueOnce(new Error("offline"));
    draft.claim(owner, game, send);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(draft.stuck.get()).toBe(true);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(draft.stuck.get()).toBe(false);
    expect(draft.linked.get()).toBe(1);
  });

  it("resumes when the game is opened again in this browser", async () => {
    const draft = await listed(run(1));
    const { work } = submission();
    void draft.track(run(2), work);
    const offline = vi.fn<LinkRuns>().mockRejectedValue(new Error("offline"));
    const release = draft.claim(owner, game, offline);
    await settled();
    release();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(offline).toHaveBeenCalledTimes(1);

    const { runs, sent, send } = server(run(1));
    const reopened = createDraftRuns();
    reopened.claim(owner, game, send);
    await settled();
    expect(sent[0]?.ids).toEqual([run(1), run(2)]);
    // The other submission may still have been on its way when the tab closed.
    expect(stored()).toBe(JSON.stringify({ [run(2)]: false }));
    runs.set(run(2), "linked");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stored()).toBeNull();
    expect(reopened.linked.get()).toBe(2);
  });

  it("keeps runs that another tab of the game added", async () => {
    const draft = await listed(run(1));
    let answer!: (value: LinkAnswer) => void;
    draft.claim(
      owner,
      game,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    localStorage.setItem(
      unlinkedRunsKey(owner, game),
      JSON.stringify({ [run(1)]: true, [run(5)]: true }),
    );
    answer(new Map([[run(1), "linked"]]));
    await settled();
    expect(stored()).toBe(JSON.stringify({ [run(5)]: true }));
  });

  it("stops for an archived game until a save shows it was restored", async () => {
    const draft = await listed(run(1));
    const { sent, send } = server(run(1));
    send.mockResolvedValueOnce("archived");
    draft.claim(owner, game, send);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(stored()).not.toBeNull();
    draft.resume();
    await settled();
    expect(sent).toHaveLength(1);
    expect(stored()).toBeNull();
  });

  it("forgets the runs of a deleted game", async () => {
    const draft = await listed(run(1));
    const send = vi.fn<LinkRuns>().mockResolvedValue("deleted");
    draft.claim(owner, game, send);
    await vi.advanceTimersByTimeAsync(600_000);
    draft.resume();
    await settled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  });

  it("writes nothing for a run that settles after the game closed", async () => {
    const { send } = server();
    for (const fails of [false, true]) {
      const draft = createDraftRuns();
      const { work, finish, fail } = submission();
      const tracked = draft.track(run(1), work).catch(() => undefined);
      const release = draft.claim(owner, game, send);
      await settled();
      release();
      // Closing after a permanent deletion also clears the stored list.
      localStorage.clear();
      if (fails) fail(new Error("offline"));
      else finish();
      await tracked;
      await vi.advanceTimersByTimeAsync(600_000);
      await draft.track(run(2), () => Promise.resolve());
      expect(localStorage).toHaveLength(0);
    }
  });

  it("does not store a run again after its list was cleared elsewhere", async () => {
    const draft = createDraftRuns();
    const { work, finish } = submission();
    void draft.track(run(1), work);
    const send = vi.fn<LinkRuns>().mockRejectedValue(new Error("offline"));
    draft.claim(owner, game, send);
    await settled();
    localStorage.clear();
    finish();
    await settled();
    expect(localStorage).toHaveLength(0);
  });

  it("lists no more runs once the game is deleted", async () => {
    const draft = await listed(run(1));
    const send = vi.fn<LinkRuns>().mockResolvedValue("deleted");
    draft.claim(owner, game, send);
    await settled();
    // A sweep that began before the save submits its next point.
    await draft.track(run(2), () => Promise.resolve());
    await vi.advanceTimersByTimeAsync(600_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(localStorage).toHaveLength(0);
  });

  it("links no run of an earlier sweep to a new game saved from the draft", async () => {
    const draft = await listed(run(1));
    const { send } = server(run(1), run(2), run(3));
    const { work, finish } = submission();
    draft.claim(owner, game, send)();
    void draft.track(run(2), work);
    const next = server(run(1), run(2), run(3));
    draft.claim(owner, otherGame, next.send);
    finish();
    await draft.track(run(3), () => Promise.resolve());
    await vi.advanceTimersByTimeAsync(600_000);
    expect(next.send).not.toHaveBeenCalled();
    expect(stored(otherGame)).toBeNull();
  });

  it("keeps the lists of two accounts in one browser apart", async () => {
    const offline = vi.fn<LinkRuns>().mockRejectedValue(new Error("offline"));
    for (const [account, id] of [
      ["ann", run(1)],
      ["bo", run(2)],
    ] as const) {
      const draft = await listed(id);
      const release = draft.claim(account, game, offline);
      await settled();
      release();
    }
    const { sent, send } = server(run(1), run(2));
    createDraftRuns().claim("ann", game, send);
    await settled();
    expect(sent).toEqual([{ gameId: game, ids: [run(1)] }]);
    expect(localStorage.getItem(unlinkedRunsKey("ann", game))).toBeNull();
    expect(localStorage.getItem(unlinkedRunsKey("bo", game))).toBe(
      JSON.stringify({ [run(2)]: true }),
    );
  });

  it("claims nothing for a new game saved from the same draft", async () => {
    const draft = await listed(run(1));
    const send = vi.fn<LinkRuns>().mockResolvedValue("archived");
    draft.claim(owner, game, send)();
    const next = server(run(1));
    draft.claim(owner, otherGame, next.send);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(next.send).not.toHaveBeenCalled();
    expect(stored(otherGame)).toBeNull();
    expect(stored()).toBe(JSON.stringify({ [run(1)]: true }));
  });

  it("ignores a stored list it cannot read", async () => {
    localStorage.setItem(
      unlinkedRunsKey(owner, game),
      JSON.stringify({ "../x": true, [run(1)]: "yes" }),
    );
    const { sent, send } = server();
    createDraftRuns().claim(owner, game, send);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent[0]?.ids).toEqual([run(1)]);
    localStorage.setItem(unlinkedRunsKey(owner, otherGame), "{");
    createDraftRuns().claim(owner, otherGame, send);
    await settled();
    expect(sent.every(({ gameId }) => gameId === game)).toBe(true);
  });
});

describe("which runs belong to the draft", () => {
  it("holds a run before its link, after it, and not once refused", async () => {
    const draft = createDraftRuns();
    const { runs, send } = server(run(1));
    runs.set(run(2), "refused");
    expect(draft.has(run(1))).toBe(false);
    const { work, finish } = submission();
    const tracked = draft.track(run(1), work);
    // A search still running already belongs to the draft that started it.
    expect(draft.has(run(1))).toBe(true);
    finish();
    await tracked;
    await draft.track(run(2), () => Promise.resolve());
    expect(draft.has(run(2))).toBe(true);
    const seen: boolean[] = [];
    draft.changed.subscribe(() => seen.push(draft.has(run(1))));
    draft.claim(owner, game, send);
    await settled();
    expect(stored()).toBeNull();
    expect(draft.has(run(1))).toBe(true);
    expect(draft.has(run(2))).toBe(false);
    // The link never drops out between leaving the list and being answered.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(false);
  });

  it.each(["deleted", "saved as another game"] as const)(
    "lets go of linked and listed runs once the game is %s",
    async (end) => {
      const draft = createDraftRuns();
      const { send } = server(run(1));
      await draft.track(run(1), () => Promise.resolve());
      draft.claim(owner, game, send);
      await settled();
      expect(draft.has(run(1))).toBe(true);
      const changes = vi.fn();
      draft.changed.subscribe(changes);
      if (end === "deleted") {
        send.mockResolvedValue("deleted");
        await draft.track(run(2), () => Promise.resolve());
        await settled();
      } else {
        draft.claim(owner, otherGame, server().send);
      }
      expect(changes).toHaveBeenCalled();
      expect(draft.has(run(1))).toBe(false);
      expect(draft.has(run(2))).toBe(false);
    },
  );

  it("lets go of linked and listed runs once its game is reported deleted", async () => {
    const draft = createDraftRuns();
    const { sent, send } = server(run(1));
    await draft.track(run(1), () => Promise.resolve());
    draft.claim(owner, game, send);
    await settled();
    // Still being submitted, so the server has not answered for it.
    void draft.track(run(2), submission().work);
    draft.gameDeleted(otherGame);
    expect(draft.has(run(1))).toBe(true);
    const attempts = sent.length;
    draft.gameDeleted(game);
    expect(draft.has(run(1))).toBe(false);
    expect(draft.has(run(2))).toBe(false);
    expect(draft.deletedGame.get()).toBe(game);
    expect(stored()).toBeNull();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sent).toHaveLength(attempts);
    expect(draft.stuck.get()).toBe(false);
  });

  it("keeps its links when the same game is claimed again", async () => {
    const draft = createDraftRuns();
    const { send } = server(run(1));
    await draft.track(run(1), () => Promise.resolve());
    draft.claim(owner, game, send)();
    draft.claim(owner, game, send);
    await settled();
    draft.claim(owner, game, send);
    expect(draft.has(run(1))).toBe(true);
  });
});
