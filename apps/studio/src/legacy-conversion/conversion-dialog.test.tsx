import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { stubLocation } from "../auth/location-stub";
import { pocketLines } from "../studio-preview/pocket-lines";
import { ConversionDialog } from "./conversion-dialog";
import { createLegacyConversionClient } from "./saved-conversion";

vi.mock("./saved-conversion", () => ({
  createLegacyConversionClient: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

it("ignores a pending copy response once the dialog unmounts", async () => {
  const { assign } = stubLocation("/games/original");
  let finish: ((id: string) => void) | undefined;
  const response = new Promise<string>((resolve) => {
    finish = resolve;
  });
  type Client = ReturnType<typeof createLegacyConversionClient>;
  const copy = vi.fn<Client["copy"]>(() => response);
  const preview = vi.fn<Client["preview"]>().mockResolvedValue({
    draft: pocketLines,
    format: "Reel Strips v3",
    gaps: [],
    hit: 35,
    poolSize: 4,
    rtp: 96,
    source: {
      kind: "run",
      gameId: "original",
      revision: 1,
      runId: "legacy-run",
    },
    sourceLabel: "Cyclic reels",
    title: "Lines copy",
  });
  vi.mocked(createLegacyConversionClient).mockReturnValue({ copy, preview });

  const user = userEvent.setup();
  const { unmount } = render(
    <ConversionDialog
      viewer="member"
      gameId="original"
      runId="legacy-run"
      trigger={document.createElement("button")}
      onClose={() => undefined}
    />,
  );
  await user.click(await screen.findByRole("checkbox"));
  await user.click(
    screen.getByRole("button", { name: "Create private Lines copy" }),
  );
  const signal = copy.mock.calls[0]?.[4];
  expect(signal?.aborted).toBe(false);
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    finish?.("copy");
    await response;
  });
  expect(assign).not.toHaveBeenCalled();
});
