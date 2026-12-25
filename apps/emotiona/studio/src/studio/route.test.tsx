import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stageOrder } from "../model/registry";
import { studioRegistry } from "./production";
import {
  createStudioHistory,
  readEntry,
  readSection,
  sectionParam,
} from "./route";

const sections = stageOrder.flatMap((stage) => {
  const items = studioRegistry.editors[stage]?.sections?.items;
  return items ? [{ stage, items }] : [];
});
const game = { stage: "game", draftId: "draft", savedId: undefined } as const;
const position = () =>
  (window.history.state as { emotionaStudioRoutePosition?: number } | null)
    ?.emotionaStudioRoutePosition;
const arrive = (state: unknown, url = "/") =>
  window.history.replaceState(state, "", url);
const at = (value: number) => arrive({ emotionaStudioRoutePosition: value });

beforeEach(() => window.history.pushState(null, "", "/"));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(sections)(
  "gives every $stage section its own name in the address",
  ({ items }) => {
    const names = items.map(({ id }) => sectionParam(items, id));
    expect(names[0]).toBeUndefined();
    expect(new Set(names).size).toBe(items.length);
    for (const [index, { id }] of items.entries()) {
      expect(readSection(items, names[index] ?? null)).toBe(id);
      if (index) expect(names[index]).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
    }
  },
);

it("names sections the way the plan does", () => {
  const names = sections.flatMap(({ items }) =>
    items.map(({ id }) => sectionParam(items, id)),
  );
  expect(names).toEqual(
    expect.arrayContaining(["win-rules", "symbols-lines", "par-sheet"]),
  );
});

it("opens the first section for an unknown one or another stage’s", () => {
  const items = studioRegistry.editors.game!.sections!.items;
  for (const name of [null, "", "nope", "par-sheet", "Win Rules"])
    expect(readSection(items, name)).toBe("Overview");
});

it("reads the first of a repeated parameter", () => {
  arrive(
    null,
    "/?studio-preview=game&studio-preview=export&studio-section=reels&studio-section=theme&studio-draft=a&studio-draft=b",
  );
  expect(readEntry()).toMatchObject({
    stage: "game",
    section: "reels",
    savedId: "a",
  });
});

it("replaces its own parameters and keeps the others", () => {
  arrive(
    { kept: true },
    "/?a=1&studio-section=reels&studio-section=theme&account-page=account",
  );
  const history = createStudioHistory();
  history.write({ ...game, section: "win-rules", savedId: "saved" });
  const params = new URLSearchParams(window.location.search);
  expect(params.getAll("studio-section")).toEqual(["win-rules"]);
  expect(params.get("studio-draft")).toBe("saved");
  expect(params.get("a")).toBe("1");
  expect(window.history.state).toMatchObject({ kept: true });
  history.write();
  expect(window.location.search).toBe("?a=1&account-page=account");
});

it("keeps its place when the browser refuses an entry", () => {
  at(4);
  const history = createStudioHistory();
  vi.spyOn(window.history, "pushState").mockImplementationOnce(() => {
    throw new DOMException("Too many calls", "SecurityError");
  });
  expect(history.write({ ...game, section: "reels" }, "pushState")).toBe(false);
  expect(position()).toBe(4);
  expect(history.write({ ...game, section: "reels" }, "pushState")).toBe(true);
  expect(position()).toBe(5);
});

it("does nothing to stay on an entry the browser never left", () => {
  at(3);
  const history = createStudioHistory();
  const go = vi.spyOn(window.history, "go").mockReturnValue();
  history.stay();
  expect(go).not.toHaveBeenCalled();
  expect(history.held()).toBe(false);
});

it.each([
  ["an earlier entry", 3, 1, 2],
  ["a later entry", 3, 5, -2],
  ["an entry without a position", 3, undefined, 3],
  ["an entry without a position, from the first", 0, undefined, 1],
])("returns once from %s", (_name, from, to, delta) => {
  at(from);
  const history = createStudioHistory();
  const go = vi.spyOn(window.history, "go").mockReturnValue();
  arrive(to === undefined ? null : { emotionaStudioRoutePosition: to });
  history.stay();
  expect(go.mock.calls).toEqual([[delta]]);
  expect(history.held()).toBe(true);
  at(from);
  expect(history.arrived()).toBe(true);
  expect(history.held()).toBe(false);
});

it("corrects once more after another press, when they settle", () => {
  vi.useFakeTimers();
  at(3);
  const history = createStudioHistory();
  const ended = vi.fn();
  history.onEnd(ended);
  const go = vi.spyOn(window.history, "go").mockReturnValue();
  at(2);
  history.stay();
  at(1);
  expect(history.arrived()).toBe(true);
  vi.advanceTimersByTime(60);
  at(2);
  expect(history.arrived()).toBe(true);
  vi.advanceTimersByTime(99);
  expect(go).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(go.mock.calls).toEqual([[1], [1]]);
  expect(ended).not.toHaveBeenCalled();
  at(3);
  expect(history.arrived()).toBe(true);
  expect(ended).toHaveBeenCalledOnce();
  expect(history.arrived()).toBe(false);
});

it("tells an entry without a position from the one it returns to", () => {
  vi.useFakeTimers();
  const history = createStudioHistory();
  history.mark();
  expect(position()).toBe(0);
  const go = vi.spyOn(window.history, "go").mockReturnValue();
  // Two quick presses: both entries are from before Studio.
  arrive(null);
  history.stay();
  arrive(null);
  expect(history.arrived()).toBe(true);
  expect(history.held()).toBe(true);
  vi.advanceTimersByTime(100);
  expect(go.mock.calls).toEqual([[1], [1]]);
  at(0);
  expect(history.arrived()).toBe(true);
  expect(history.held()).toBe(false);
});

it("marks only an entry without a position, and keeps its state", () => {
  arrive({ kept: true });
  const history = createStudioHistory();
  history.mark();
  expect(window.history.state).toEqual({
    kept: true,
    emotionaStudioRoutePosition: 0,
  });
  at(4);
  history.mark();
  expect(position()).toBe(4);
});

it("lets go after a second, or when told to", () => {
  vi.useFakeTimers();
  at(3);
  const history = createStudioHistory();
  const ended = vi.fn();
  history.onEnd(ended);
  vi.spyOn(window.history, "go").mockReturnValue();
  at(2);
  history.stay();
  vi.advanceTimersByTime(999);
  expect(history.held()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(history.held()).toBe(false);
  expect(ended).toHaveBeenCalledOnce();
  history.stay();
  history.release();
  expect(history.held()).toBe(false);
  vi.advanceTimersByTime(5000);
  expect(ended).toHaveBeenCalledOnce();
});
