import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { readPayCell } from "../../model/paytable-model";
import type { ChatState } from "../contract";
import { draftFingerprint } from "../draft-fingerprint";
import { createChatAccount } from "./account";
import { InBar, InThread } from "./entries";
import { createChatSession } from "./session";
import type { AnswerEntry, ChoiceEntry, HandoffEntry } from "./session";

const hostile = '<img src=x onerror="alert(1)"> [free](https://evil.example)';

function open(sources: ChatState["sources"] = []) {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const session = createChatSession(draft, () => "Orchard");
  const actions = {
    settled: vi.fn(),
    review: vi.fn(),
    openOptimize: vi.fn(),
    openGenerate: vi.fn(),
  };
  return { draft, session, actions, account: createChatAccount(sources) };
}

afterEach(() => vi.unstubAllGlobals());

const answer: AnswerEntry = {
  kind: "answer",
  id: 1,
  title: "Hit rate 28.40%, 2.80 points under the 31.20% target",
  brief: "Hit rate 28.40% vs 31.20% target",
  lines: [`${hostile} wins most often.`],
  table: {
    measure: "spins",
    compared: true,
    rows: [{ name: hostile, now: "28.40%", before: "31.20%" }],
  },
  figures: ["hit-rate"],
  estimate: true,
  note: null,
  comparison: null,
  unmeasured: false,
  summary: "",
};

const choice: ChoiceEntry = {
  kind: "choice",
  id: 2,
  title: "Which Cherry awards, and by how much?",
  choices: [
    {
      label: "5 × Cherry → 12×",
      edits: [{ symbol: "s1", count: 5, award: "12", mode: null }],
    },
  ],
  symbolIds: new Map([["s1", "cherry"]]),
  base: draftFingerprint(orchardLines),
  picked: null,
  summary: "",
};

const handoff: HandoffEntry = {
  kind: "handoff",
  id: 3,
  stage: "generate",
  budget: 10_000,
  cut: false,
  lines: [],
  summary: "",
};

describe("an answer", () => {
  it("shows a game's and a model's text as plain text", () => {
    const { container } = render(<InThread {...open()} entry={answer} />);
    const card = screen.getByRole("article", { name: "Answer" });
    expect(
      within(card).getByRole("rowheader", { name: hostile }),
    ).toBeVisible();
    expect(within(card).getByRole("listitem")).toHaveTextContent(hostile);
    expect(container.querySelector("img, a")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("compares only when there is an earlier game", () => {
    const { rerender } = render(<InThread {...open()} entry={answer} />);
    const earlier = { name: "Before last proposal" };
    expect(screen.getByRole("columnheader", earlier)).toBeVisible();
    rerender(
      <InThread
        {...open()}
        entry={{
          ...answer,
          table: {
            measure: "spins",
            compared: false,
            rows: [{ name: "Cherry", now: "28.40%", before: null }],
          },
        }}
      />,
    );
    expect(screen.queryByRole("columnheader", earlier)).toBeNull();
    expect(screen.getAllByRole("cell")).toHaveLength(1);
  });

  it("labels an estimate once, in the table's heading when it has one", () => {
    const tag = "Base-game estimate";
    const { rerender } = render(<InThread {...open()} entry={answer} />);
    expect(screen.getByText(tag).parentElement).toHaveTextContent(
      "Where wins come from",
    );
    rerender(<InThread {...open()} entry={{ ...answer, table: null }} />);
    expect(screen.getAllByText(tag)).toHaveLength(1);
    for (const table of [answer.table, null]) {
      rerender(
        <InThread {...open()} entry={{ ...answer, table, estimate: false }} />,
      );
      expect(screen.queryByText(tag)).toBeNull();
    }
  });

  it("offers Optimize instead of a table when Studio can't measure", () => {
    const props = open();
    render(
      <InThread
        {...props}
        entry={{ ...answer, table: null, unmeasured: true }}
      />,
    );
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Optimize" }));
    expect(props.actions.openOptimize).toHaveBeenCalledOnce();
  });

  it("opens in full from the bar", () => {
    const props = open();
    render(<InBar {...props} entry={answer} />);
    expect(screen.getByText(answer.brief)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Read answer" }));
    expect(props.actions.review).toHaveBeenCalledOnce();
  });
});

describe("a choice", () => {
  it("says so and takes none once the game has changed", () => {
    const props = open();
    props.draft.edit("Other", (value) => ({
      ...value,
      lines: value.lines.slice(0, 1),
    }));
    render(<InThread {...props} entry={choice} />);
    expect(screen.getByText(/^The game changed after/u)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "5 × Cherry → 12×" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Never mind" })).toBeEnabled();
  });

  it("shows which one was taken", () => {
    render(<InThread {...open()} entry={{ ...choice, picked: 0 }} />);
    expect(
      screen.getByRole("button", { name: "5 × Cherry → 12×", pressed: true }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Never mind" })).toBeDisabled();
  });
});

describe("while the panel asks to connect", () => {
  const disconnected = () =>
    open([{ source: "openrouter", state: "not-connected" }]);

  it("still takes a choice, which only changes the game", async () => {
    const request = vi.fn<typeof fetch>(() => Promise.reject(new Error()));
    vi.stubGlobal("fetch", request);
    const { draft, session, ...props } = disconnected();
    session.entries.set([choice]);
    render(<InThread {...props} session={session} entry={choice} />);
    expect(screen.getByRole("button", { name: "Never mind" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "5 × Cherry → 12×" }));
    await waitFor(() =>
      expect(session.entries.get().at(-1)).toMatchObject({ kind: "note" }),
    );
    expect(
      readPayCell(draft.revision.get().value, { symbolId: "cherry", count: 5 }),
    ).toMatchObject({ amount: "12" });
    const asked = request.mock.calls.map(([path]) => path);
    expect(asked).not.toContain("/api/studio/chat");
  });

  it("offers no button that would send a message", () => {
    const entry = {
      kind: "info",
      id: 4,
      text: "Studio’s chat didn’t answer.",
      again: "make 5 cherries pay 12x",
    } as const;
    const { rerender } = render(<InThread {...open()} entry={entry} />);
    expect(screen.getByRole("button", { name: "Send again" })).toBeEnabled();
    rerender(<InThread {...disconnected()} entry={entry} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

it.each([answer, choice, handoff])("shows what the $kind cost", (entry) => {
  const said = "OpenRouter charged $0.004 for this reply.";
  for (const View of [InThread, InBar]) {
    const { rerender, unmount } = render(
      <View {...open()} entry={{ ...entry, cost: 0.004 }} />,
    );
    expect(screen.getByText(said)).toBeVisible();
    rerender(<View {...open()} entry={entry} />);
    expect(screen.queryByText(said)).toBeNull();
    unmount();
  }
});

describe("a hand-off", () => {
  it.each([InThread, InBar])("opens Generate with its budget", (View) => {
    const props = open();
    render(<View {...props} entry={handoff} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Generate with 10,000 rounds" }),
    );
    expect(props.actions.openGenerate).toHaveBeenCalledWith(10_000);
  });

  it.each([InThread, InBar])("says that a budget was cut", (View) => {
    render(
      <View {...open()} entry={{ ...handoff, budget: 500_000, cut: true }} />,
    );
    expect(
      screen.getByText(/^Generate searches at most 500,000 rounds/u),
    ).toBeVisible();
  });
});
