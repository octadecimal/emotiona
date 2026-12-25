import type { ComponentType } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnDemand } from "../model/registry";
import { LazyBoundary } from "./lazy-boundary";
import { onDemand } from "./on-demand";

const Stage = ({ name }: { name: string }) => <p>Stage {name}</p>;

function renderBoundary(view: OnDemand<ComponentType<{ name: string }>>) {
  render(
    <LazyBoundary
      view={view}
      loading={<p role="status">Loading</p>}
      failure={(retry) => (
        <button type="button" onClick={retry}>
          Try again
        </button>
      )}
    >
      {(View) => <View name="Optimize" />}
    </LazyBoundary>,
  );
}

describe("LazyBoundary", () => {
  beforeEach(() => {
    // React reports every caught error to the console.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the loading state, then the view", async () => {
    renderBoundary(onDemand(() => Promise.resolve(Stage)));
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByText("Stage Optimize")).toBeVisible();
  });

  it("renders a view that has already loaded without a loading state", async () => {
    const view = onDemand(() => Promise.resolve(Stage));
    await view.load();
    renderBoundary(view);
    expect(screen.getByText("Stage Optimize")).toBeVisible();
  });

  it("recovers from a failed load with Try again", async () => {
    const importView = vi
      .fn<() => Promise<typeof Stage>>()
      .mockRejectedValueOnce(new TypeError("404"))
      .mockRejectedValueOnce(new TypeError("404"))
      .mockResolvedValue(Stage);
    renderBoundary(onDemand(importView));
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Stage Optimize")).toBeVisible();
    expect(importView).toHaveBeenCalledTimes(3);
  });

  it("is not broken by an earlier silent failure", async () => {
    const importView = vi
      .fn<() => Promise<typeof Stage>>()
      .mockRejectedValueOnce(new TypeError("404"))
      .mockResolvedValue(Stage);
    const view = onDemand(importView);
    await view.load().catch(() => undefined);
    renderBoundary(view);
    expect(await screen.findByText("Stage Optimize")).toBeVisible();
  });
});
