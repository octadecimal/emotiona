import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import examples from "../../../docs/symbol-model/v2/examples.json";
import { StudioNavigationContext } from "./studio-navigation";
import { parseSymbolRunSpec } from "./symbols/model";
import { decodeSymbolRun } from "./symbols/results";
import { readSymbolShape } from "./symbols/wire";
import type { SymbolTargets } from "./targets/symbol-targets";
import { Workspace } from "./workspace";

const fixture = (name: string) =>
  examples.find((entry) => entry.name === name)!;
const fairRun = "complete-with-later-discards";
let fixtureName = fairRun;

// Use a small recorded run at the authoring boundary. The workspace, buckets,
// playback and edit client beneath it still use their real implementations.
vi.mock("./targets/symbol-targets", () => ({
  SymbolTargets: ({
    initialDraft,
    modelSelector,
    onGenerated,
  }: ComponentProps<typeof SymbolTargets>) => (
    <>
      {modelSelector}
      <button
        type="button"
        onClick={() => {
          const exchange = fixture(fixtureName);
          const spec = parseSymbolRunSpec(
            JSON.stringify(exchange.request.body),
          );
          const wire = readSymbolShape("Run", exchange.response.body);
          const result = decodeSymbolRun(JSON.stringify(wire), spec, wire.plan);
          onGenerated({ ...result, spec }, initialDraft);
        }}
      >
        Generate recorded run
      </button>
    </>
  ),
}));

const userGame = (id: string) => (
  <Workspace game={{ id, kind: "personal", name: id }} actions={undefined} />
);

async function generate(user: ReturnType<typeof userEvent.setup>) {
  const model = screen.getByRole("combobox", { name: "Generation model" });
  if (!(model instanceof HTMLSelectElement))
    throw new Error("Missing model control");
  if (model.value !== "Symbols") await user.selectOptions(model, "Symbols");
  await user.click(
    screen.getByRole("button", { name: "Generate recorded run" }),
  );
}

async function find(user: ReturnType<typeof userEvent.setup>, seed: string) {
  const field = screen.getByRole("textbox", { name: "Find seed" });
  await user.clear(field);
  await user.type(field, seed);
  await user.click(screen.getByRole("button", { name: "Find" }));
}

const buckets = () => screen.getByRole("button", { name: "Buckets" });

it("docks only the active workspace in its supplied shell", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  try {
    const user = userEvent.setup();
    function workspaces(active: boolean) {
      return (
        <StudioNavigationContext.Provider
          value={{ runNavHost: host, stickyHeight: 0 }}
        >
          <Workspace
            game={{ id: "active", kind: "personal", name: "Active" }}
            actions={undefined}
            active={active}
          />
          <div hidden>
            <Workspace
              game={{ id: "hidden", kind: "personal", name: "Hidden" }}
              actions={undefined}
              active={false}
            />
          </div>
        </StudioNavigationContext.Provider>
      );
    }
    const { rerender } = render(workspaces(true));
    const dock = within(host).getByRole("navigation", { name: "Run views" });
    expect(within(dock).getByText("Targets")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(host).queryByRole("combobox", { name: "Run" })).toBeNull();

    await generate(user);
    expect(within(host).getByRole("combobox", { name: "Run" })).toBeVisible();
    const checks = within(dock).getByRole("button", { name: "Checks" });
    await user.click(checks);
    expect(checks).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "Targets met" })).toHaveFocus();
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);

    rerender(workspaces(false));
    expect(host).toBeEmptyDOMElement();
  } finally {
    host.remove();
  }
});

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  fixtureName = fairRun;
  vi.unstubAllGlobals();
});

it("opens, edits, replays and restores an exact bucket on the original run", async () => {
  let swapRequests = 0;
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    if (path !== "/api/v2/swaps" || typeof init.body !== "string") {
      throw new Error(`Unexpected request ${path}`);
    }
    const fields = readSymbolShape("SwapRequest", JSON.parse(init.body));
    const edit = fixture(fields.swaps.length ? "same-key-swap" : "undo-swaps");
    expect(fields).toEqual(edit.request.body);
    swapRequests++;
    if (swapRequests === 1) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              code: "service_busy",
              message: "The service is busy.",
              path: null,
            },
          }),
          {
            status: 503,
            headers: { "Content-Type": "application/json", "Retry-After": "1" },
          },
        ),
      );
    }
    return Promise.resolve(jsonResponse(edit.response.body));
  });
  const user = userEvent.setup();
  render(userGame("A"));
  await generate(user);
  const picker = screen.getByRole("combobox", { name: "Run" });
  const originalId = (picker as HTMLSelectElement).value;
  await user.click(screen.getByRole("button", { name: "Overview" }));
  const distribution = screen.getByRole("region", {
    name: "Payout distribution",
  });
  await user.click(
    within(distribution).getByText("Exact payout details", {
      selector: "summary",
    }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Open bucket 3×" }),
  );
  const selected = screen.getByRole("group", { name: "Selected bucket" });
  const metrics = selected.textContent;
  expect(metrics).toContain("3×");
  await user.click(
    screen.getByRole("button", { name: "Select retained seed 1" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Select discarded seed 8" }),
  );
  const swapButton = screen.getByRole("button", { name: "Swap seeds" });
  await user.click(swapButton);
  expect(
    await screen.findByText("Retry available after the service wait."),
  ).toBeVisible();
  expect(swapButton).toHaveAttribute("aria-disabled", "true");
  await user.click(swapButton);
  expect(swapRequests).toBe(1);
  await waitFor(
    () => expect(swapButton).toHaveAttribute("aria-disabled", "false"),
    { timeout: 2_000 },
  );
  await user.click(swapButton);
  await screen.findByRole("button", { name: "Select retained seed 8" });
  expect(picker).toHaveValue(originalId);
  expect(picker).toHaveDisplayValue("Run 1 · Symbols · Edited · 36 draws");
  expect(selected.textContent).toBe(metrics);
  await user.click(
    screen.getByRole("button", { name: "Replay draw for seed 8" }),
  );
  expect(screen.getByRole("slider", { name: "Candidate draw" })).toHaveValue(
    "9",
  );
  expect(screen.getByText(/Pre-swap playback/)).toBeVisible();
  expect(screen.getByText("Discarded · 3× full")).toBeVisible();
  await user.click(buckets());
  await user.click(screen.getByRole("button", { name: "Undo last swap" }));
  await screen.findByRole("button", { name: "Select retained seed 1" });
  expect(picker).toHaveValue(originalId);
  expect(picker).toHaveDisplayValue("Run 1 · Symbols · 36 draws");
  expect(
    screen.getByRole("button", { name: "Undo last swap" }),
  ).toHaveAttribute("aria-disabled", "true");
});

it("finds an unseen return and exposes the two overlapping matches", async () => {
  fixtureName = "sampled-run-with-unseen-key";
  const detail = fixture("detail-shared-winning-lines");
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    expect(path).toBe("/api/v2/detail");
    expect(init.body).toBe(JSON.stringify(detail.request.body));
    return Promise.resolve(jsonResponse(detail.response.body));
  });
  const user = userEvent.setup();
  render(userGame("A"));
  await generate(user);
  await user.click(buckets());
  await find(user, "513,576");
  await user.click(
    screen.getByRole("button", { name: "Inspect seed 513,576" }),
  );
  const inspection = await screen.findByRole("region", {
    name: "Seed 513,576 · 1×",
  });
  const grid = await within(inspection).findByRole("table", {
    name: "Draw grid",
  });
  expect(
    within(grid).getAllByRole("cell", { name: /winning cell/ }),
  ).toHaveLength(5);
  expect(
    within(inspection).getByText(/unseen in the forecast and has no quota/),
  ).toBeVisible();
  const components = within(inspection).getByRole("list", {
    name: "Winning components",
  });
  expect(components).toHaveTextContent("Path 1 from the left");
  expect(components).toHaveTextContent("Path 2 from the left");
  expect(components).toHaveTextContent("3 matched, threshold 3");
});

it.each(["game", "run"] as const)(
  "ignores late edit and detail responses after changing %s",
  async (change) => {
    const requests = new Map<
      string,
      { signal: AbortSignal; answer: (response: Response) => void }
    >();
    vi.stubGlobal(
      "fetch",
      (path: string, { signal }: RequestInit) =>
        new Promise<Response>((answer) => {
          if (signal) requests.set(path, { signal, answer });
        }),
    );
    const user = userEvent.setup();
    const { rerender } = render(userGame("A"));
    await generate(user);
    await user.click(buckets());
    await find(user, "1");
    await user.click(screen.getByRole("button", { name: "Inspect seed 1" }));
    await user.click(
      screen.getByRole("button", { name: "Select retained seed 1" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Select discarded seed 8" }),
    );
    await user.click(screen.getByRole("button", { name: "Swap seeds" }));
    const detail = requests.get("/api/v2/detail")!;
    const swap = requests.get("/api/v2/swaps")!;
    expect(detail.signal.aborted).toBe(false);
    expect(swap.signal.aborted).toBe(false);
    if (change === "game") {
      rerender(userGame("B"));
    } else {
      await user.click(screen.getByRole("button", { name: "Edit targets" }));
    }
    await generate(user);
    await user.click(buckets());
    expect(detail.signal.aborted).toBe(true);
    expect(swap.signal.aborted).toBe(true);
    await act(() => {
      detail.answer(
        jsonResponse({
          seed: 1,
          key: "3/1",
          stakes: 1,
          cells: ["a", "a", "a"],
          awards: [
            {
              symbolId: "a",
              count: 3,
              tierCount: 3,
              award: 300,
              path: 0,
              edge: "left",
              cells: [
                [0, 0],
                [0, 1],
                [0, 2],
              ],
            },
          ],
        }),
      );
      swap.answer(jsonResponse(fixture("same-key-swap").response.body));
      return Promise.resolve();
    });
    expect(screen.queryByText("Draw grid")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Edited/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Swap history (0)")).toBeVisible();
  },
);
