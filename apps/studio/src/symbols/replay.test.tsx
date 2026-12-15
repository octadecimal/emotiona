import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import examples from "../../../../docs/symbol-model/v2/examples.json";
import { ReplayLauncher } from "../replay/replay";
import { createSymbolClient } from "./client";
import { createSymbolDraft, prepareSymbolPlan } from "./draft";
import type { VerifiedSymbolReplay } from "./files";
import { MAX_SYMBOL_BUNDLE_BYTES } from "./wire";

afterEach(() => vi.unstubAllGlobals());

const fixture = (name: string) =>
  examples.find((entry) => entry.name === name)!;
const edited = fixture("replay-edited");
const rawEdited = JSON.stringify(edited.request.body, null, 2) + "\n";
const gameId = "123e4567-e89b-42d3-a456-426614174000";
const replacementDetail = {
  seed: 8,
  cells: ["a", "a", "a"],
  stakes: 1,
  key: "3/1",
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
};
const picker = () => screen.getByLabelText("Emotiona JSON file");
const open = () => screen.getByRole("button", { name: "Open replay" });

function file(raw = rawEdited) {
  return new File([raw], "pool.json", { type: "application/json" });
}

it("opens an edited symbol replay from its original file text", async () => {
  const request = vi.fn((path: string) =>
    Promise.resolve(
      Response.json(
        path === "/api/v2/detail" ? replacementDetail : edited.response.body,
      ),
    ),
  );
  vi.stubGlobal("fetch", request);
  const user = userEvent.setup();
  render(<ReplayLauncher />);
  await user.click(open());
  await user.upload(picker(), file());
  expect(await screen.findByText(/Read-only replay/)).toBeVisible();
  expect(request).toHaveBeenCalledWith(
    "/api/v2/replay",
    expect.objectContaining({ body: rawEdited }),
  );
  expect(screen.getByText(/1 recorded swap$/)).toBeVisible();
  await user.type(
    screen.getByRole("textbox", { name: "Inspect seed" }),
    "8{Enter}",
  );
  expect(
    await screen.findByText(/Draw 9 · Retained at sampling position 2/),
  ).toBeVisible();
  expect(await screen.findByRole("table", { name: "Draw grid" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Return" }));
  expect(open()).toHaveFocus();
});

it("requires session-only confirmation and freezes the original run and verified edits", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json(edited.response.body)),
  );
  const user = userEvent.setup();
  const importReplay = vi.fn<(replayed: VerifiedSymbolReplay) => void>();
  render(
    <ReplayLauncher
      gameId={gameId}
      audience="public"
      onSymbolReplay={importReplay}
    />,
  );
  await user.click(open());
  await user.upload(picker(), file());
  const confirmation = await screen.findByRole("dialog", {
    name: "Add replay to game?",
  });
  expect(
    within(confirmation).getByText(/session-only Symbols run/),
  ).toBeVisible();
  await user.click(
    within(confirmation).getByRole("button", { name: "Cancel" }),
  );
  expect(importReplay).not.toHaveBeenCalled();
  expect(open()).toHaveFocus();
  await user.click(open());
  await user.upload(picker(), file());
  const add = await screen.findByRole("button", {
    name: "Add replay",
  });
  await user.click(add);
  expect(importReplay).toHaveBeenCalledTimes(1);
  const replayed = importReplay.mock.calls[0]?.[0];
  expect(replayed?.gameId).toBe(gameId);
  expect(replayed?.submitted.shuffledSeedIds).toEqual(
    Uint32Array.of(0, 1, 2, 29),
  );
  expect(replayed?.edit.shuffledSeeds).toEqual([0, 8, 2, 29]);
});

it("ignores a matching symbol replay after the workspace unmounts", async () => {
  const user = userEvent.setup();
  const importReplay = vi.fn();
  let finish!: (response: Response) => void;
  const late = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetch = vi
    .fn<(path: string, init: RequestInit) => Promise<Response>>()
    .mockReturnValue(late);
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(
    <ReplayLauncher
      key={gameId}
      gameId={gameId}
      onSymbolReplay={importReplay}
    />,
  );
  await user.click(open());
  await user.upload(picker(), file());
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  rerender(
    <ReplayLauncher
      key="new-game"
      gameId="new-game"
      onSymbolReplay={importReplay}
    />,
  );
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  await act(async () => {
    finish(Response.json(edited.response.body));
    await late;
  });
  expect(importReplay).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("retains frozen variant inputs when rebuilding the editable draft", async () => {
  const optimized = fixture("replay-optimized");
  const request = vi.fn(() =>
    Promise.resolve(Response.json(optimized.response.body)),
  );
  const replay = await createSymbolClient(request).replayJson(
    JSON.stringify(optimized.request.body),
    new AbortController().signal,
  );
  expect(prepareSymbolPlan(createSymbolDraft(replay.submitted.spec))).toEqual({
    valid: true,
    value: replay.submitted.spec,
  });
  expect(Object.isFrozen(replay.submitted.spec.model.symbols[0])).toBe(true);
  expect(Object.isFrozen(replay.submitted.run.plan.quotas)).toBe(true);
  expect(Object.isFrozen(replay.swaps)).toBe(true);
  expect(Object.isFrozen(replay.submitted.shuffledSeedIds)).toBe(false);
});

it("rejects a mismatched replay response before opening it", async () => {
  const source = fixture("replay-edited");
  const response = { ...source.response.body, fingerprint: "0".repeat(64) };
  const client = createSymbolClient(() =>
    Promise.resolve(Response.json(response)),
  );
  await expect(
    client.replayJson(rawEdited, new AbortController().signal),
  ).rejects.toMatchObject({
    code: "bundle_mismatch",
    path: "/fingerprint",
  });
});

it("admits large symbol files but rejects files above 16 MiB before dispatch", async () => {
  const request = vi.fn(() =>
    Promise.resolve(Response.json(edited.response.body)),
  );
  vi.stubGlobal("fetch", request);
  const user = userEvent.setup();
  render(<ReplayLauncher />);
  await user.click(open());
  await user.upload(
    picker(),
    file(rawEdited.padEnd(MAX_SYMBOL_BUNDLE_BYTES + 1)),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("16 MiB");
  expect(request).not.toHaveBeenCalled();
  const padding =
    MAX_SYMBOL_BUNDLE_BYTES - new TextEncoder().encode(rawEdited).byteLength;
  const raw = rawEdited + " ".repeat(padding);
  await user.upload(picker(), file(raw));
  expect(await screen.findByText(/Read-only replay/)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(1);
});
