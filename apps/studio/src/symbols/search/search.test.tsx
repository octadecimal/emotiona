import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import examples from "../../../../../docs/symbol-model/v2/examples.json";
import { createSymbolClient } from "../client";
import { parseSymbolRunSpec } from "../model";
import { decodeSymbolPlan } from "../results";
import { readSymbolShape } from "../wire";
import { SymbolSearch } from "./symbol-search";

function exchange(name: string) {
  const fixture = examples.find((entry) => entry.name === name);
  if (!fixture) throw new Error("Missing symbol contract exchange " + name);
  return fixture;
}

const searchFixture = exchange("frequency-search");
const spec = parseSymbolRunSpec(JSON.stringify(searchFixture.request.body));
const variant = readSymbolShape(
  "Run",
  exchange("variant-run-with-frozen-basis").response.body,
);
const original = decodeSymbolPlan(
  JSON.stringify({
    ...variant.plan,
    forecast: {
      ...variant.plan.forecast,
      denominator: "125",
      entries: [
        { key: "0/1", mass: "60", sparse: false },
        { key: "1/1", mass: "64", sparse: false },
        { key: "3/1", mass: "1", sparse: false },
      ],
      expectedRtp: "268/5",
      hitRate: "52/1",
    },
    estimatedDraws: "125",
  }),
  spec,
);

function clientWithSearchReply(body: unknown) {
  return createSymbolClient((path, bytes) => {
    expect(path).toBe("/api/v2/search");
    expect(JSON.parse(bytes)).toEqual({
      ...spec,
      quotas: { mode: "explicit", counts: original.quotas },
    });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
}

function response(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
}

it("sends the source allocation and accepts the rechecked variant", async () => {
  const client = clientWithSearchReply(searchFixture.response.body);
  expect(client).toHaveProperty("search");
  const result = await client.search(
    spec,
    original,
    new AbortController().signal,
  );
  expect(result.selected.estimate).toMatchObject({
    estimatedDraws: "27",
    score: "4/27",
    limitingKey: "3/1",
  });
  expect(result.selected.spec.fitBasis).toEqual({
    weights: [
      { id: "a", weight: 1 },
      { id: "b", weight: 4 },
    ],
    quotas: original.quotas,
  });
});

it.each(["/selected/spec", "/selected/index"])(
  "rejects a stale selection at %s",
  async (path) => {
    const body = readSymbolShape("Search", searchFixture.response.body);
    const selected =
      path === "/selected/spec"
        ? { ...body.selected, spec: { ...body.selected.spec, seed: 1 } }
        : { ...body.selected, index: 2 };
    await expect(
      clientWithSearchReply({ ...body, selected }).search(
        spec,
        original,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "invalid_response", path });
  },
);

it("keeps the source selected when a canceled variant arrives after returning", async () => {
  let deliver: (reply: Response) => void = () => {
    throw new Error("The delayed transport has not started.");
  };
  let runSignal: AbortSignal | undefined;
  const delayed = new Promise<Response>((resolve) => {
    deliver = resolve;
  });
  const client = createSymbolClient((path, _body, signal) => {
    if (path === "/api/v2/search")
      return Promise.resolve(response(searchFixture.response.body));
    if (path === "/api/v2/plan") return Promise.resolve(response(variant.plan));
    expect(path).toBe("/api/v2/runs");
    runSignal = signal;
    return delayed;
  });

  function Runs() {
    const [view, setView] = useState("search");
    if (view !== "search") return <h2>{view}</h2>;
    return (
      <SymbolSearch
        active
        client={client}
        spec={spec}
        plan={original}
        retainedCount={3}
        onBack={() => setView("Source run")}
        onGenerated={() => setView("Variant run")}
      />
    );
  }

  const user = userEvent.setup();
  render(<Runs />);
  await user.click(await screen.findByRole("button", { name: "Skip to best" }));
  await user.click(
    screen.getByRole("button", { name: "Generate separate variant" }),
  );
  await waitFor(() => expect(runSignal).toBeDefined());
  await user.click(screen.getByRole("button", { name: "Back to source run" }));
  expect(runSignal?.aborted).toBe(true);
  await act(async () => {
    deliver(response(variant));
    await delayed;
  });
  expect(screen.getByRole("heading", { name: "Source run" })).toBeVisible();
});
