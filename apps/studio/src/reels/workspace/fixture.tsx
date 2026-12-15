import "@fontsource-variable/inter";
import "../../styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { fetchAccount, onUnauthenticated } from "../../auth/client";
import { sendStudioRequest } from "../../service-transport";
import { createSymbolClient } from "../../symbols/client";
import { createServiceClient, parseRunSpec } from "../../targets/service";
import type { SymbolRunSpec } from "../../symbols/types";
import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import { openReelDraft } from "../draft/draft";
import { readReelRunSpec } from "../draft/wire";
import { ReelWorkspace } from "./workspace";
import type { ReelWorkspaceProps } from "./workspace";
import { createReelWorkspaceClient, postReelWorkspace } from "./service";

const game = {
  id: "e9afced4-6168-4db7-96fc-a2fe3811ab33",
  title: "5×3 Lines starter",
};
const client = createReelWorkspaceClient(postReelWorkspace);
const fixed = createServiceClient(sendStudioRequest);
const symbols = createSymbolClient(sendStudioRequest);

function fixtureBody(name: string): unknown {
  return exchanges.find((example) => example.name === name)?.request.body;
}

const symbolSpec: SymbolRunSpec = {
  versions: { api: 2, engine: 2, estimator: 1, fitter: 1 },
  seed: 0,
  budget: 36,
  poolSize: 4,
  rtpMicros: 100_000_000,
  hitMicros: 50_000_000,
  volatility: "low",
  quotas: { mode: "fitted" },
  model: {
    columns: 3,
    rows: 1,
    symbols: [
      {
        id: "a",
        name: "A",
        art: "a",
        weight: 1,
        tiers: [{ count: 3, award: 300 }],
      },
      {
        id: "b",
        name: "B",
        art: "b",
        weight: 1,
        tiers: [{ count: 3, award: 100 }],
      },
    ],
    rules: { mode: "lines", direction: "both", paths: [[0, 0, 0]] },
  },
};

async function load(signal: AbortSignal): Promise<ReelWorkspaceProps | null> {
  if (!(await fetchAccount(signal))) return null;
  const spec = readReelRunSpec(fixtureBody("starter-plan"));
  const fixedSpec = parseRunSpec({
    seed: 0,
    budget: 30,
    poolSize: 4,
    rtpPercent: 100,
    hitPercent: 50,
    volatility: "low",
    quotas: { mode: "fixed", counts: [2, 1, 0, 1, 0, 0, 0, 0, 0] },
    thresholds: [0.5, 0.75, 0.75, 1, 1, 1, 1, 1, 1],
  });
  const [plan, fixedRun, symbolRun] = await Promise.all([
    client.draft.plan(spec, signal),
    fixed.generate(fixedSpec, signal),
    symbols
      .plan(symbolSpec, signal)
      .then((plan) => symbols.generate(plan, signal)),
  ]);
  const common = { gameId: game.id, gameTitle: game.title };
  return {
    game,
    client,
    initial: {
      spec,
      draft: openReelDraft(spec),
      forecast: plan.forecast,
      plan,
    },
    initialHistory: [
      {
        ...common,
        apiVersion: 1,
        id: "fixed-sample",
        label: "Fixed starter",
        spec: fixedSpec,
        run: fixedRun,
      },
      {
        ...common,
        apiVersion: 2,
        id: "symbol-sample",
        label: "Symbol starter",
        submitted: symbolRun,
      },
    ],
  };
}

function ReelWorkspaceFixture() {
  const [state, setState] = useState<ReelWorkspaceProps | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const unsubscribe = onUnauthenticated(() => {
      controller.abort();
      setState(null);
    });
    void load(controller.signal).then(
      (workspace) => {
        if (!controller.signal.aborted) setState(workspace);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Could not load sample runs.",
          );
      },
    );
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, []);
  if (state) return <ReelWorkspace {...state} />;
  return (
    <main className="studio-container reel-workspace-main">
      <h1>Reel workspace</h1>
      {error ? (
        <p role="alert">{error}</p>
      ) : state === null ? (
        <a href={"/sign-in?next=" + encodeURIComponent(location.pathname)}>
          Sign in to open the reel workspace
        </a>
      ) : (
        <p role="status">Loading starter and sample histories…</p>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The reel workspace root is missing.");
createRoot(root).render(<ReelWorkspaceFixture />);
