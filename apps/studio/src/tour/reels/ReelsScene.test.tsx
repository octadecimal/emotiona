import { act, fireEvent, render, within } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import type { TourScene } from "../scene";
import type { ReelCardId } from "./cards";
import { ReelsScene } from "./ReelsScene";

it("requires selection of the third stop before allowing the editor move", async () => {
  const bounds = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 150, 100));
  const ref = createRef<TourScene<ReelCardId>>();
  const host = document.createElement("div");
  const controller = new AbortController();
  const complete = vi.fn();
  const fail = vi.fn();
  try {
    const { getByRole } = render(
      <>
        <ReelsScene
          ref={ref}
          controlsHost={{
            element: host,
            attempt: {
              signal: controller.signal,
              outcome: undefined,
              complete,
              fail,
            },
          }}
        />
        <div ref={(node) => node?.append(host)} />
      </>,
    );
    async function prepare(retrying: boolean, outcome?: string) {
      let ready!: Promise<void>;
      await act(() => {
        ready = ref.current!.prepare(
          "reels-reorder",
          0,
          controller.signal,
          retrying,
          outcome,
        );
        return Promise.resolve();
      });
      await ready;
    }

    await prepare(false);
    const reel = () => within(getByRole("region", { name: "Reel 1" }));
    expect(reel().getByRole("button", { name: "Stop 1, Lemon" })).toBeVisible();
    const controls = within(host);
    const move = controls.getByRole("button", { name: "Move up" });
    expect(move).toBeDisabled();
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(controls.getByRole("button", { name: "Stop 2, Cherry" }));
    expect(
      reel().getByRole("button", { name: "Stop 2, Cherry", pressed: true }),
    ).toBeVisible();
    expect(
      reel().getByRole("button", { name: "Stop 0, Cherry", pressed: false }),
    ).toBeVisible();
    expect(move).toHaveFocus();
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(move);
    expect(complete).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
    expect(
      reel().getByRole("button", { name: "Stop 1, Cherry", pressed: true }),
    ).toBeVisible();
    expect(
      reel()
        .getAllByRole("button", { name: /^Stop / })
        .map((stop) => stop.getAttribute("aria-label")),
    ).toEqual([
      "Stop 0, Cherry",
      "Stop 1, Cherry",
      "Stop 2, Lemon",
      "Stop 3, Lemon",
    ]);

    await prepare(true);
    expect(reel().getByRole("button", { name: "Stop 1, Lemon" })).toBeVisible();
    expect(
      reel().getByRole("button", { name: "Stop 0, Cherry", pressed: true }),
    ).toBeVisible();
    expect(
      reel().getByRole("button", { name: "Stop 2, Cherry", pressed: false }),
    ).toBeVisible();
    expect(controls.getByRole("button", { name: "Move up" })).toBeDisabled();
    const example = await ref.current!.skip!(
      "reels-reorder",
      0,
      controller.signal,
    );
    await prepare(false, example);
    expect(
      reel().getByRole("button", { name: "Stop 1, Cherry" }),
    ).toBeVisible();
    expect(host).toBeEmptyDOMElement();
    expect(complete).toHaveBeenCalledOnce();
  } finally {
    bounds.mockRestore();
  }
});
