// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { orchardLines } from "../model/lines-starter";
import { resetToasts, ToastHost } from "@slotbench/ui/toast";
import { RunHistory } from "./run-history";

const selection = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("../runs/selection", () => ({
  useGenerationSelection: () => selection.value,
}));

afterEach(() => {
  cleanup();
  resetToasts();
  vi.unstubAllGlobals();
});

const body = {
  runs: [
    {
      id: "a".repeat(32),
      createdAt: 1,
      available: true,
      bookmarked: false,
      state: "succeeded",
      bytes: 1,
      cursor: 1,
      seedCount: 1,
      expiresAt: 4_000_000_000,
      snapshotHash: "b".repeat(64),
      inputDigest: "c".repeat(64),
      resultDigest: "d".repeat(64),
      provenance: null,
      failure: null,
    },
  ],
  measuredBytes: 0,
  reservedBytes: 0,
  ownerQuotaBytes: 0,
  installationQuotaBytes: 0,
  retentionSeconds: 86400,
};

const view = (owner: string) => (
  <RunHistory
    owner={owner}
    draft={orchardLines}
    gameId="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
  />
);
const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));

it("leaves another owner's selection alone and reloads for a new owner", async () => {
  const refreshHistory = vi.fn();
  selection.value = { owner: "other", refreshHistory };
  const fetcher = vi.fn((url: string) =>
    Promise.resolve(
      url.endsWith("/bookmark")
        ? new Response(null, { status: 404 })
        : Response.json(body),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = render(view("owner"));
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^Keep / }));
  await settle();
  expect(refreshHistory).not.toHaveBeenCalled();
  const loads = fetcher.mock.calls.length;
  result.rerender(view("second"));
  await settle();
  expect(fetcher.mock.calls.length).toBe(loads + 1);
});

it("clears the load error once a refresh succeeds", async () => {
  selection.value = null;
  let status = 500;
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json(body, { status })),
  );
  const result = render(view("owner"));
  await settle();
  screen.getByText(
    "Run history could not be loaded. Check your connection, then refresh.",
  );
  status = 200;
  result.rerender(view("second"));
  await settle();
  expect(
    screen.queryByText(
      "Run history could not be loaded. Check your connection, then refresh.",
    ),
  ).toBeNull();
});

it("reports busy while a result is being kept", async () => {
  selection.value = null;
  const onBusyChange = vi.fn();
  let finish = () => {};
  vi.stubGlobal("fetch", (url: string) =>
    url.endsWith("/bookmark")
      ? new Promise<Response>((done) => {
          finish = () => done(new Response(null, { status: 204 }));
        })
      : Promise.resolve(Response.json(body)),
  );
  render(
    <RunHistory
      owner="owner"
      draft={orchardLines}
      gameId="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
      onBusyChange={onBusyChange}
    />,
  );
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^Keep / }));
  await settle();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  finish();
  await settle();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it.each([
  ["keeping", false, /^Keep /, "Keeping"],
  ["releasing", true, /^Release /, "Releasing"],
])(
  "says when %s a result failed after the list closed",
  async (_name, bookmarked, button, action) => {
    selection.value = null;
    let fail = () => {};
    vi.stubGlobal("fetch", (url: string) =>
      url.endsWith("/bookmark")
        ? new Promise<Response>((done) => {
            fail = () => done(new Response(null, { status: 500 }));
          })
        : Promise.resolve(
            Response.json({
              ...body,
              runs: [{ ...body.runs[0], bookmarked }],
            }),
          ),
    );
    render(<ToastHost />);
    const result = render(view("owner"));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: button }));
    // Without the server's time, a release asks first.
    if (bookmarked)
      fireEvent.click(screen.getByRole("button", { name: "Delete result" }));
    await settle();
    result.unmount();
    fail();
    await settle();
    screen.getByText(`${action} the result didn’t finish. Try again.`);
  },
);

it("draws no list when there are no runs", async () => {
  selection.value = null;
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ ...body, runs: [] })),
  );
  render(view("owner"));
  await settle();
  screen.getByText("No generation runs for this draft yet.");
  expect(screen.queryByRole("list")).toBeNull();
});
