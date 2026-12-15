import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import examples from "../../../../docs/symbol-model/v2/examples.json";
import { createSymbolDraft, parseSymbolRunSpec } from "../symbols";
import { SymbolTargets } from "./symbol-targets";

function sample(name: string) {
  const example = examples.find((entry) => entry.name === name);
  if (
    !example ||
    typeof example.response.body !== "object" ||
    !("plan" in example.response.body)
  )
    throw new Error("Missing exchange");
  return {
    spec: parseSymbolRunSpec(JSON.stringify(example.request.body)),
    run: example.response.body,
    plan: example.response.body.plan,
  };
}

function deferredResponse() {
  let complete!: (value: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  return { promise, complete };
}

function setup(
  fetch: (path: string, request: RequestInit) => Promise<Response>,
) {
  const onGenerated = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const fixture = sample("complete-with-later-discards");
  const draft = createSymbolDraft(fixture.spec);
  const view = render(
    <SymbolTargets
      initialDraft={draft}
      submittedDraft={draft}
      starter={false}
      modelSelector={null}
      onDraftChange={() => undefined}
      onGenerated={onGenerated}
      headingRef={null}
    />,
  );
  const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
  const generate = screen.getByRole("button", { name: "Generate" });
  return { fixture, budget, generate, onGenerated, unmount: view.unmount };
}

afterEach(() => vi.unstubAllGlobals());

it("ignores A → B → A plan completions and submits the latest displayed plan", async () => {
  const pending: ReturnType<typeof deferredResponse>[] = [];
  const fetch = vi.fn((path: string, request: RequestInit) => {
    if (path === "/api/v2/runs") {
      const { run } = sample("complete-with-later-discards");
      return Promise.resolve(
        Response.json({ ...run, plan: { ...run.plan, estimatedDraws: "9" } }),
      );
    }
    if (!request.signal) throw new Error("Missing signal");
    const response = deferredResponse();
    pending.push(response);
    return response.promise;
  });
  const { fixture, budget, generate, onGenerated } = setup(fetch);
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(budget, { target: { value: "1" } });
  await waitFor(() => expect(pending).toHaveLength(2));
  fireEvent.change(budget, { target: { value: "36" } });
  await waitFor(() => expect(pending).toHaveLength(3));
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  expect(fetch.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  await act(async () => {
    pending[0]!.complete(Response.json(fixture.plan));
    pending[1]!.complete(Response.json(sample("short-run").plan));
    await Promise.all([pending[0]!.promise, pending[1]!.promise]);
  });
  expect(generate).toBeDisabled();
  await act(async () => {
    pending[2]!.complete(Response.json(fixture.plan));
    await pending[2]!.promise;
  });
  expect(generate).toBeEnabled();
  fireEvent.click(generate);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /run must match the displayed plan/i,
  );
  expect(fetch.mock.calls.at(-1)?.[1].body).toEqual(
    fetch.mock.calls[2]?.[1].body,
  );
  expect(onGenerated).not.toHaveBeenCalled();
});

it("ignores a generation discarded during the request and aborts work on unmount", async () => {
  const { plan, run } = sample("short-run");
  const generation = deferredResponse();
  const fetch = vi.fn((path: string, request: RequestInit) =>
    path === "/api/v2/runs"
      ? generation.promise
      : typeof request.body === "string" && request.body.includes('"budget":1,')
        ? Promise.resolve(Response.json(plan))
        : new Promise<Response>(() => {}),
  );
  const { budget, generate, onGenerated, unmount } = setup(fetch);
  fireEvent.change(budget, { target: { value: "1" } });
  await waitFor(() => expect(generate).toBeEnabled());
  fireEvent.click(generate);
  expect(generate).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(budget).toHaveValue(36);
  await act(async () => {
    generation.complete(Response.json(run));
    await generation.promise;
  });
  expect(onGenerated).not.toHaveBeenCalled();
  const runCall = fetch.mock.calls.find(([path]) => path === "/api/v2/runs");
  expect(runCall?.[1].signal?.aborted).toBe(true);
  await waitFor(() => {
    expect(fetch.mock.calls.at(-1)?.[1].body).toContain('"budget":36,');
  });
  const latestSignal = fetch.mock.calls.at(-1)?.[1].signal;
  expect(latestSignal?.aborted).toBe(false);
  unmount();
  expect(latestSignal?.aborted).toBe(true);
});

it("waits for Retry-After and retries planning only on request", async () => {
  const user = userEvent.setup();
  const { plan } = sample("complete-with-later-discards");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: "service_busy",
            message: "All slots are busy.",
            path: null,
          },
        },
        { status: 503, headers: { "Retry-After": "1" } },
      ),
    )
    .mockResolvedValueOnce(Response.json(plan));
  const { generate } = setup(fetch);
  const retry = await screen.findByRole("button", { name: "Retry plan" });
  expect(retry).toBeDisabled();
  expect(generate).toBeDisabled();
  await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2_000 });
  expect(fetch).toHaveBeenCalledTimes(1);
  await user.click(retry);
  await waitFor(() => expect(generate).toBeEnabled());
  expect(fetch).toHaveBeenCalledTimes(2);
});
