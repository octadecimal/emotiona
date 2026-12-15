import "@fontsource-variable/inter";
import "../../styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import { fetchAccount } from "../../auth/client";
import {
  createGamesClient,
  GamesError,
  REEL_MODEL,
  validateAppend,
} from "../../games/client";
import type {
  AppendRun,
  PreparedMutation,
  Receipt,
  ReplaceSwaps,
} from "../../games/client";
import { readReelRunSpec, readReelShape } from "../draft/wire";
import { ArrangementSearch } from "./arrangement-search";
import type {
  ArrangementSource,
  ArrangementVariant,
} from "./arrangement-search";
import { createArrangementClient } from "./client";

function fixtureRun(name: string, label: string): ArrangementSource {
  const fixture = exchanges.find((entry) => entry.name === name);
  const request = fixture?.request;
  const input = request && "body" in request ? request.body : undefined;
  if (!input || !("spec" in input) || !("swaps" in input))
    throw new Error("Missing arrangement source fixture.");
  return {
    runId: crypto.randomUUID(),
    label,
    spec: readReelRunSpec(input.spec),
    swaps: readReelShape("Swaps", input.swaps),
  };
}

function useFixtureSave() {
  return useState(() => {
    const games = createGamesClient(fetch, { reels: true });
    const createId = crypto.randomUUID();
    let context: string | undefined;
    let game: Receipt | undefined;
    const saved = new Set<string>();
    let retry: { id: string; request: PreparedMutation } | undefined;

    return async (source: ArrangementSource, variant: ArrangementVariant) => {
      if (!context) {
        const account = await fetchAccount();
        if (!account) throw new Error("Sign in to save the synthetic variant.");
        context = await games.connect(account.username);
      }
      game ??= await games.send(
        games.prepare(context, {
          type: "create",
          operationId: createId,
          title: "Arrangement search sandbox",
          visibility: "private",
        }),
      );

      if (retry) await send(retry);

      async function send(operation: NonNullable<typeof retry>) {
        try {
          game = await games.send(operation.request);
          saved.add(operation.id);
          retry = undefined;
        } catch (error) {
          // The receipt may have been lost. Reuse the exact operation before
          // sending another write based on the current revision.
          if (
            !(error instanceof GamesError) ||
            error.status === 0 ||
            error.status >= 500
          )
            retry = operation;
          else retry = undefined;
          throw error;
        }
      }

      async function write(
        operationId: string,
        change: AppendRun | ReplaceSwaps,
      ) {
        if (!game || !context)
          throw new Error("The sandbox game is unavailable.");
        if (saved.has(operationId)) return;
        const request = games.prepare(context, {
          ...change,
          operationId,
          gameId: game.gameId,
          expectedContentRevision: game.contentRevision,
          expectedAudience: {
            visibility: game.visibility,
            visibilityRevision: game.visibilityRevision,
          },
        });
        await send({ id: operationId, request });
      }

      const original: AppendRun = {
        type: "appendRun",
        origin: "generated",
        model: REEL_MODEL,
        spec: source.spec,
        runId: source.runId,
      };
      await write(source.runId, validateAppend(original, game.gameId));
      if (source.swaps.length > 0)
        await write("edit-" + source.runId, {
          type: "replaceSwaps",
          model: REEL_MODEL,
          runId: source.runId,
          swaps: source.swaps,
        });
      await write(variant.runId, validateAppend(variant, game.gameId));
    };
  })[0];
}

const search = createArrangementClient();

function App() {
  const [history, setHistory] = useState(() => [
    fixtureRun("arrangement-first", "Any Pays starter"),
    fixtureRun("arrangement-edited-source", "Edited Lines starter"),
    fixtureRun("arrangement-no-improvement", "No-improvement reference"),
  ]);
  const [selected, select] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = useFixtureSave();
  const source = history.find(({ runId }) => runId === selected) ?? history[0];
  if (!source) return null;

  async function generate(append: ArrangementVariant) {
    if (!source) return;
    setSaving(true);
    try {
      await save(source, append);
      setHistory((current) => [
        ...current,
        {
          runId: append.runId,
          label: "Variant " + (current.length - 2),
          spec: append.spec,
          swaps: [],
        },
      ]);
      select(append.runId);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="reel-draft">
      <header className="reel-draft-header">
        <h1>Arrangement search</h1>
        <a href={"/sign-in?next=" + encodeURIComponent(location.pathname)}>
          Sign in
        </a>
      </header>
      <label className="reel-draft-card">
        Run history
        <select
          value={source.runId}
          onChange={(event) => select(event.currentTarget.value)}
          disabled={saving}
        >
          {history.map(({ runId, label }) => (
            <option key={runId} value={runId}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <ArrangementSearch
        source={source}
        search={search}
        onGenerate={generate}
      />
    </div>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
