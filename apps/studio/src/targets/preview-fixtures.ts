import examples from "../../../../docs/solar-ridge/service/examples.json";
import { parseRunSpec, serializeRunSpec } from "./service";
import type { RunSpec, ServiceTransport } from "./service";

function exchange(name: string) {
  const value = examples.find((example) => example.name === name);
  if (!value) throw new Error(`Missing contract example ${name}`);
  return value;
}

export const previewScenarios = [
  { name: "complete", label: "Complete pool" },
  { name: "budget-below-pool", label: "Budget below pool" },
  { name: "fixed-plan", label: "Explicit quota plan" },
  { name: "infeasible-targets", label: "Infeasible targets" },
] as const;

export type PreviewScenario = (typeof previewScenarios)[number]["name"];

export function previewSpec(name: PreviewScenario): RunSpec {
  return parseRunSpec(exchange(name).request.body);
}

const matchingExchanges = previewScenarios.flatMap<{
  path: string;
  requests: string[];
  status: number;
  body: unknown;
}>(({ name }) => {
  const recorded = exchange(name);
  const { body, status } = recorded.response;
  const serialized = serializeRunSpec(recorded.request.body);
  if (status === 200 && body.plan) {
    const spec = previewSpec(name);
    const equivalentFixed = serializeRunSpec({
      ...spec,
      quotas: { mode: "fixed", counts: body.plan.quotas },
    });
    // Equivalent explicit quotas leave the fitted sigma and every run result intact.
    return [
      {
        path: "/api/v1/plan",
        requests: [serialized, equivalentFixed],
        status,
        body: body.plan,
      },
      {
        path: "/api/v1/runs",
        requests: [serialized, equivalentFixed],
        status,
        body,
      },
    ];
  }
  return [
    { path: recorded.request.path, requests: [serialized], status, body },
  ];
});

export const previewTransport: ServiceTransport = (path, body, signal) => {
  signal.throwIfAborted();
  const recorded = matchingExchanges.find(
    (value) => value.path === path && value.requests.includes(body),
  );
  const result = path === "/api/v1/plan" ? "plan" : "run";
  return Promise.resolve(
    new Response(
      JSON.stringify(
        recorded?.body ?? {
          error: {
            code: "invalid_run_spec",
            message: `No recorded ${result} for these settings. Reset the example or choose another scenario.`,
            path: null,
          },
        },
      ),
      {
        status: recorded?.status ?? 422,
        headers: { "Content-Type": "application/json" },
      },
    ),
  );
};
