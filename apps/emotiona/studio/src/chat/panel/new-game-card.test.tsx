// A described game's card over OpenRouter: what it says it cost, and what it
// offers while the chat is disconnected.

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import type { ChatState } from "../contract";
import { replySamples } from "../contract-files";
import { createChatAccount } from "./account";
import { InBar, InThread } from "./entries";
import { GameOpenerContext } from "./open-game";
import { createChatSession } from "./session";

const described = replySamples.find(({ name }) => name === "a new game")?.reply;

const said = "OpenRouter charged $0.004 for this reply.";

afterEach(() => vi.unstubAllGlobals());

/** A conversation in which a paid reply described a game. */
async function describedGame(sources: ChatState["sources"] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        Response.json(
          path === "/api/studio/chat"
            ? {
                version: 1,
                status: "reply",
                source: "openrouter",
                reply: JSON.stringify(described),
                model: "vendor/model",
                cost: "0.004",
              }
            : {
                support: { method: "enumerated" },
                assessment: {
                  blockers: [],
                  coverageGaps: [],
                  export: "blocked",
                },
                planHash: null,
                exactPayoutEvidence: [],
              },
        ),
      ),
    ),
  );
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const session = createChatSession(draft, () => "Orchard");
  await session.send("a volatile orchard at night");
  const card = session.entries.get().at(-1);
  if (card?.kind !== "new-game") throw new Error(JSON.stringify(card));
  const props = {
    session,
    account: createChatAccount(sources),
    actions: { settled: vi.fn(), review: vi.fn() },
  };
  return { session, props, card };
}

describe("a described game's cost", () => {
  it.each([InThread, InBar])("is on the waiting card", async (View) => {
    const { props, card } = await describedGame();
    render(<View {...props} entry={card} />);
    expect(screen.getByText(said)).toBeVisible();
  });

  it.each([
    ["created", "markCreated"],
    ["replaced", "replaceGame"],
    ["discarded", "discard"],
  ] as const)("stays once it is %s", async (status, settle) => {
    const { session, props, card } = await describedGame();
    session[settle](card.id);
    const settled = session.entries.get().find(({ id }) => id === card.id);
    expect(settled).toMatchObject({ kind: "new-game", status, cost: 0.004 });
    // The note of a replacement repeats nothing: the charge counts once.
    expect(session.spent()).toBe(0.004);
    render(
      session.entries
        .get()
        .map((entry) => <InThread key={entry.id} {...props} entry={entry} />),
    );
    expect(screen.getAllByText(said)).toHaveLength(1);
  });
});

it("can be created, replace the game or go while the panel asks to connect", async () => {
  const { props, card } = await describedGame([
    { source: "openrouter", state: "not-connected" },
  ]);
  render(
    <GameOpenerContext value={{ starters: [], open: vi.fn() }}>
      <InThread {...props} entry={card} />
    </GameOpenerContext>,
  );
  for (const name of ["Create as new game", "Replace this game", "Discard"])
    expect(screen.getByRole("button", { name })).toBeEnabled();
});
