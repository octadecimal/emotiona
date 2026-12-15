import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useState } from "react";
import type { Swap, SwapResult } from "../targets/service";
import { BucketInspector, initialBucketView } from "./buckets";
import type { BucketView, GuidedBucketAction } from "./buckets";

function practice(
  requestSwaps: (
    swaps: readonly Swap[],
    signal: AbortSignal,
  ) => Promise<SwapResult>,
) {
  const controls = document.createElement("div");
  const controller = new AbortController();
  const complete = vi.fn();
  const guidedSwap = { controls, signal: controller.signal, complete };

  function Example() {
    const [view, setView] = useState<BucketView>({
      ...initialBucketView,
      retainedSeed: 50_430,
      replacementSeed: 50_431,
    });
    const [practice, setPractice] = useState<{
      swaps: readonly Swap[];
      edit: SwapResult | undefined;
    }>({ swaps: [], edit: undefined });
    return (
      <BucketInspector
        data={{
          seed: 50_430,
          budget: 2,
          drawBuckets: [0, 0],
          shuffledSeeds: [50_430],
          candidates: { count: 2, counts: [2] },
          retained: { count: 1, counts: [1] },
          quotas: [1],
          labels: ["100×+"],
          payouts: [150],
        }}
        headingRef={null}
        guidedSwap={guidedSwap}
        view={view}
        onChange={setView}
        onReplay={() => {}}
        requestSwaps={requestSwaps}
        {...practice}
        onSwaps={(swaps, edit) => setPractice({ swaps, edit })}
      />
    );
  }

  render(<Example />);
  return { actions: within(controls), controller, complete };
}

it("keeps the verified swap visible until the learner undoes it", async () => {
  const request = vi
    .fn<(swaps: readonly Swap[]) => Promise<SwapResult>>()
    .mockResolvedValueOnce({ shuffledSeeds: [50_431], fingerprint: "edited" })
    .mockResolvedValueOnce({
      shuffledSeeds: [50_430],
      fingerprint: "original",
    });
  const { actions, complete } = practice(request);
  const swap = actions.getByRole("button", { name: "Swap seeds" });
  expect(actions.queryByRole("button", { name: "Undo last swap" })).toBeNull();
  fireEvent.click(swap);
  const undo = await actions.findByRole("button", { name: "Undo last swap" });
  expect(undo).toBe(swap);
  expect(screen.getByRole("list", { name: "Applied swaps" })).toHaveTextContent(
    "50,430 → 50,431",
  );
  expect(complete).not.toHaveBeenCalled();
  fireEvent.click(undo);
  await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
  expect(screen.getByText("Swap history (0)")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Applied swaps" })).toBeNull();
});

it("leaves history empty on failure and ignores a later result after cancellation", async () => {
  let finish!: (result: SwapResult) => void;
  const pending = new Promise<SwapResult>((resolve) => {
    finish = resolve;
  });
  const request = vi
    .fn<(swaps: readonly Swap[], signal: AbortSignal) => Promise<SwapResult>>()
    .mockRejectedValueOnce(new Error("Service unavailable"))
    .mockReturnValueOnce(pending);
  const { actions, controller, complete } = practice(request);
  const swap = actions.getByRole("button", { name: "Swap seeds" });
  fireEvent.click(swap);
  expect(await actions.findByRole("alert")).toHaveTextContent(
    "Service unavailable",
  );
  expect(screen.getByText("Swap history (0)")).toBeVisible();

  fireEvent.click(swap);
  const signal = request.mock.calls[1]?.[1];
  controller.abort();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    finish({ shuffledSeeds: [50_431], fingerprint: "edited" });
    await pending;
  });
  expect(screen.getByText("Swap history (0)")).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
});

function reference(
  action: "find" | "replay",
  filter: BucketView["filter"],
  budget = 500_000,
) {
  const controls = document.createElement("div");
  document.body.append(controls);
  const replay = vi.fn();
  const complete = vi.fn();
  const guidedBucket: GuidedBucketAction = {
    action,
    controls,
    attempt: {
      complete,
      fail: vi.fn(),
      outcome: undefined,
      signal: new AbortController().signal,
    },
  };
  const draws = Array<number>(2_141).fill(0);
  draws[2_139] = 8;
  draws[2_140] = 8;

  function Example() {
    const [view, setView] = useState<BucketView>({
      ...initialBucketView,
      bucket: 8,
      filter,
      found: action === "replay" ? 50_430 : undefined,
    });
    return (
      <BucketInspector
        data={{
          seed: 48_291,
          budget,
          drawBuckets: draws,
          shuffledSeeds: [50_430],
          candidates: { count: 2_141, counts: [2_139, 0, 0, 0, 0, 0, 0, 0, 2] },
          retained: { count: 1, counts: [0, 0, 0, 0, 0, 0, 0, 0, 1] },
          quotas: [0, 0, 0, 0, 0, 0, 0, 0, 1],
          labels: ["0×", "1×", "2×", "3×", "4×", "5×", "6×", "7×", "100×+"],
          payouts: [0, 0, 0, 0, 0, 0, 0, 0, 150],
        }}
        headingRef={null}
        guidedBucket={guidedBucket}
        view={view}
        onChange={setView}
        onReplay={replay}
        requestSwaps={() => Promise.reject(new Error("Unexpected swap"))}
        swaps={[]}
        edit={undefined}
        onSwaps={() => {}}
        readOnly
      />
    );
  }
  const { unmount } = render(<Example />);
  return {
    actions: within(controls),
    complete,
    replay,
    dispose: () => {
      unmount();
      controls.remove();
    },
  };
}

it("finds the exact retained row without falling back to the All filter", () => {
  for (const filter of ["Discarded", "Retained"] as const) {
    const { actions, complete, dispose } = reference("find", filter);
    try {
      const input = actions.getByRole("textbox", { name: "Find seed" });
      const find = actions.getByRole("button", { name: /^Find$/ });
      fireEvent.change(input, { target: { value: "50430x" } });
      fireEvent.click(find);
      expect(actions.getByRole("alert")).toBeVisible();
      expect(complete).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "50,430" } });
      fireEvent.click(find);
      expect(screen.getByRole("button", { name: filter })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const row = screen.queryByRole("row", { name: /50,430 2,140 Retained/ });
      if (filter === "Discarded") {
        expect(actions.getByRole("alert")).toBeVisible();
        expect(row).toBeNull();
        expect(complete).not.toHaveBeenCalled();
      } else {
        expect(row).toHaveAttribute("data-found", "true");
        expect(complete).toHaveBeenCalledTimes(1);
      }
    } finally {
      dispose();
    }
  }
});

it("only offers the guided replay for the original reference row", () => {
  const wrong = reference("replay", "Retained", 110_000);
  try {
    expect(wrong.actions.queryByRole("button")).toBeNull();
    expect(wrong.complete).not.toHaveBeenCalled();
  } finally {
    wrong.dispose();
  }
  const right = reference("replay", "Retained");
  try {
    const replay = right.actions.getByRole("button", {
      name: "Replay draw for seed 50,430",
    });
    expect(right.complete).not.toHaveBeenCalled();
    fireEvent.click(replay);
    expect(right.replay).toHaveBeenCalledExactlyOnceWith(2_140);
    expect(right.complete).toHaveBeenCalledExactlyOnceWith(
      "Replayed retained seed 50,430 at draw 2,140. It paid 150×.",
    );
  } finally {
    right.dispose();
  }
});
