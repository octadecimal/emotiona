import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GameOpenerContext } from "../chat/panel/open-game";
import { fitSession } from "../fit/fit-session";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import type { StudioRegistry } from "../model/registry";
import { loadOnDemandCode } from "../tour/test-helpers";
import { StudioHost } from "./host";
import type { PreviewHistoryProps, PreviewPersistence } from "./host";
import { studioRegistry } from "./production";
import { createPreviewPersistence } from "./saved-history";

const described: LinesDraft = {
  ...orchardLines,
  symbols: orchardLines.symbols.map((symbol, index) =>
    index ? symbol : { ...symbol, name: "Described" },
  ),
};
const opened = vi.fn();
let draft: StudioDraft<LinesDraft>;

/** Stands in for the chat card, which asks the host the same way. */
function Editor(props: { draft: StudioDraft<LinesDraft> }) {
  const opener = use(GameOpenerContext);
  const { value } = useStudioValue(props.draft.revision);
  const steps = useStudioValue(props.draft.history).position;
  draft = props.draft;
  return (
    <section aria-label="Editor">
      <p>
        {value.symbols[0]?.name}, {steps} steps
      </p>
      <button
        type="button"
        onClick={({ currentTarget }) =>
          opener?.open(
            {
              id: "chat",
              name: "High-volatility Free Spins",
              label: "High-volatility Free Spins",
              kind: "custom",
              input: () => described,
            },
            currentTarget,
            opened,
          )
        }
      >
        Create as new game
      </button>
    </section>
  );
}

const registry: StudioRegistry<LinesDraft> = {
  ...studioRegistry,
  editors: { ...studioRegistry.editors, game: { requires: [], View: Editor } },
};
let history: PreviewHistoryProps<LinesDraft>;
const persistence: PreviewPersistence<LinesDraft> = {
  ...createPreviewPersistence("tester", () => null),
  linkRuns: () => Promise.resolve(new Map()),
  Chooser: ({ startBlock }) => <>{startBlock}</>,
  History: (props) => {
    history = props;
    return null;
  },
};
const user = userEvent.setup();
const click = async (name: string) =>
  user.click(await screen.findByRole("button", { name }));
const editor = () => screen.findByRole("region", { name: "Editor" });
const answer = async (name: string) =>
  user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name,
    }),
  );

async function start() {
  render(
    <StudioHost
      registry={registry}
      viewer="tester"
      persistence={persistence}
    />,
  );
  await click("Start 5×3 Lines");
  expect(await editor()).toHaveTextContent("Cherry, 0 steps");
}
const edit = () =>
  act(() =>
    draft.edit("Lines", (value) => ({
      ...value,
      lines: value.lines.slice(0, 3),
    })),
  );
const save = () =>
  act(() =>
    history.attach({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Kept",
      version: 1,
      value: draft.revision.get().value,
    }),
  );
async function expectDescribedGame() {
  await waitFor(async () =>
    expect(await editor()).toHaveTextContent("Described, 0 steps"),
  );
  expect(history.name).toBe("High-volatility Free Spins");
  expect(history.saved).toBeUndefined();
  expect(opened).toHaveBeenCalledOnce();
}

beforeAll(loadOnDemandCode, 60_000);
beforeEach(() => {
  opened.mockReset();
  window.history.pushState(null, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("opens a described game at once when nothing would be lost", async () => {
  await start();
  save();
  await click("Create as new game");
  await expectDescribedGame();
  expect(
    screen.getByRole("heading", { level: 1, name: /Game/u }),
  ).toHaveFocus();
});

it("asks first when the open game has unsaved changes", async () => {
  await start();
  edit();
  await click("Create as new game");
  await answer("Cancel");
  expect(await editor()).toHaveTextContent("Cherry, 1 steps");
  expect(opened).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create as new game" }),
    ).toHaveFocus(),
  );

  await click("Create as new game");
  await answer("Discard and open");
  await expectDescribedGame();
});

it("asks first about an unapplied edit, and keeps it on Cancel", async () => {
  await start();
  act(() =>
    draft.setPendingEdit({
      stage: "game",
      name: "award",
      discard: { label: "Discard", run: () => {} },
    }),
  );
  await click("Create as new game");
  await answer("Cancel");
  expect(draft.pending.get()).toBe(true);
  expect(opened).not.toHaveBeenCalled();
});

it("opens during a run as any other game does, without asking about it", async () => {
  await start();
  save();
  const run = fitSession(draft);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  act(() => void run.start("tester"));
  expect(run.geneticState.get().kind).toBe("running");
  await click("Create as new game");
  await expectDescribedGame();
  expect(run.geneticState.get().kind).toBe("running");
  expect(fitSession(draft).geneticState.get().kind).toBe("idle");
});

it("asks before the described game is itself lost, because nothing else holds it", async () => {
  await start();
  save();
  await click("Create as new game");
  await expectDescribedGame();
  await click("Create as new game");
  expect(await screen.findByRole("alertdialog")).toBeVisible();
});
