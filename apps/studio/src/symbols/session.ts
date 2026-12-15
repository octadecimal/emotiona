import type {
  SymbolClient,
  SubmittedSymbolForecast,
  SubmittedSymbolPlan,
  SubmittedSymbolRun,
} from "./client";
import { prepareSymbolForecast, prepareSymbolPlan } from "./draft";
import type { SymbolDraft } from "./draft";
import { requireContract } from "./errors";
import { sameSymbolValue } from "./results";

type Operation = "forecast" | "plan" | "generate";

export interface SymbolSessionSnapshot {
  readonly gameId: string;
  readonly draft: SymbolDraft;
  readonly pending: Operation | null;
  readonly forecast: SubmittedSymbolForecast | null;
  readonly plan: SubmittedSymbolPlan | null;
  readonly run: SubmittedSymbolRun | null;
}

/**
 * An edit or game reset invalidates outstanding work even if subsequent edits
 * reconstruct the same spec. The caller controls when to request each operation.
 */
export function createSymbolSession(
  client: SymbolClient,
  gameId: string,
  initialDraft: SymbolDraft,
  separator: "." | "," = ".",
) {
  let draft = structuredClone(initialDraft);
  let activeGame = gameId;
  let pending: { controller: AbortController; operation: Operation } | null =
    null;
  let forecast: SubmittedSymbolForecast | null = null;
  let plan: SubmittedSymbolPlan | null = null;
  let run: SubmittedSymbolRun | null = null;

  function cancelPending(): void {
    const previous = pending;
    pending = null;
    previous?.controller.abort();
  }

  async function submit<T>(
    operation: Operation,
    request: (signal: AbortSignal) => Promise<T>,
    accept: (result: T) => void,
  ): Promise<T | null> {
    cancelPending();
    const job = { operation, controller: new AbortController() };
    pending = job;
    try {
      const result = await request(job.controller.signal);
      if (pending !== job) return null;
      accept(result);
      return result;
    } catch (error) {
      if (pending !== job) return null;
      throw error;
    } finally {
      if (pending === job) pending = null;
    }
  }

  return {
    getSnapshot(): SymbolSessionSnapshot {
      return {
        gameId: activeGame,
        draft: structuredClone(draft),
        pending: pending?.operation ?? null,
        forecast,
        plan,
        run,
      };
    },
    edit(next: SymbolDraft): void {
      cancelPending();
      draft = structuredClone(next);
      plan = null;
      if (forecast) {
        const nextModel = prepareSymbolForecast(draft, separator);
        if (
          !nextModel.valid ||
          !sameSymbolValue(nextModel.value, forecast.spec)
        )
          forecast = null;
      }
    },
    reset(nextGame: string, next: SymbolDraft): void {
      cancelPending();
      activeGame = nextGame;
      draft = structuredClone(next);
      forecast = null;
      plan = null;
      run = null;
    },
    cancelPending,
    async requestForecast(): Promise<SubmittedSymbolForecast | null> {
      const prepared = prepareSymbolForecast(draft, separator);
      if (!prepared.valid) throw prepared.issue;
      return submit(
        "forecast",
        (signal) => client.forecast(prepared.value, signal),
        (result) => {
          forecast = result;
        },
      );
    },
    async requestPlan(): Promise<SubmittedSymbolPlan | null> {
      const prepared = prepareSymbolPlan(draft, separator);
      if (!prepared.valid) throw prepared.issue;
      plan = null;
      return submit(
        "plan",
        (signal) => client.plan(prepared.value, signal),
        (result) => {
          plan = result;
          forecast = Object.freeze({
            spec: Object.freeze({
              versions: result.spec.versions,
              model: result.spec.model,
            }),
            forecast: result.plan.forecast,
          });
        },
      );
    },
    async generate(): Promise<SubmittedSymbolRun | null> {
      const displayed = plan;
      requireContract(
        displayed,
        "/plan",
        "Request and display a validated plan before generating.",
        "invalid_plan",
      );
      return submit(
        "generate",
        (signal) => client.generate(displayed, signal),
        (result) => {
          run = result;
        },
      );
    },
  };
}
