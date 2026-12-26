import {
  jsonSchema,
  mustPass,
  type Json,
  type Registry,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import type { Game } from "mechanaria-engine-core/document";
import { buildGraph } from "mechanaria-engine-core/graph";
import {
  createHttpRequest,
  type PlayerRequest,
} from "mechanaria-engine-core/systems/backend/http";
import {
  sessionRulesSchema,
  type SessionRules,
} from "mechanaria-engine-core/wire";
import { z } from "zod";
import { later } from "./later.ts";

/** The name of the operator's group in the backend of a game. */
const child = "operator";

const unfinishedSchema = z.object({
  rounds: z.array(
    z.object({ round: z.string(), step: z.string() }).catchall(jsonSchema),
  ),
});
/** A round that a stop left open, as the round store describes it. */
export type Unfinished = z.infer<typeof unfinishedSchema>["rounds"][number];

export interface OperatorParts {
  readonly game: Game;
  readonly libraries: Registry;
  /**
   * The storage, the clock and the random source. Every graph uses the same ones: they
   * remember nothing of a graph, and have no trigger that the end of one could cut off.
   */
  readonly systems: readonly RunningSystem<unknown>[];
  /** Hears why a pick failed. The player hears only that the round is void. */
  readonly pickFailed: (reason: string) => void;
}

/** The game's operator group, answering any number of requests at once. */
export interface Operator {
  readonly rules: SessionRules;
  /**
   * Rejects when it fails, or with the signal's reason. What it had begun is then cut
   * off, and its round, if it has one, is left for a restart.
   */
  answer(asked: PlayerRequest, end?: AbortSignal): Promise<Json>;
  /** The rounds that a stop left open. Ask before the first request. */
  unfinished(): Promise<readonly Unfinished[]>;
  finish(found: Unfinished): Promise<void>;
  /** Cuts off everything that runs, wherever it is. */
  stop(): void;
}

/**
 * Runs the group in a graph of its own for each request. A model holds what one request
 * is about, so two in one graph would write over each other's fields, even two of one
 * session. What they must share, the modules keep once for each storage.
 */
export function createOperator(parts: OperatorParts): Operator {
  const { game, libraries, systems, pickFailed } = parts;
  const running = new Set<(reason: Error) => void>();

  const open = (asked: PlayerRequest) => {
    const answer = later<Json>();
    const failure = later<never>();
    // It can fail before anyone waits for it, and nobody has to.
    failure.promise.catch(() => {});
    const request = createHttpRequest(asked, answer.resolve);
    const graph = mustPass(
      "The backend of the game",
      buildGraph({
        game,
        side: "backend",
        libraries,
        systems: [...systems, request],
        engineFields: {},
        report: failure.reject,
      }),
    );
    const { [child]: group, [`${child}.session`]: session } =
      graph.scope.targets;
    if (!group || !session) {
      graph.stop();
      throw new Error(
        `The backend of the game has no operator with a session. Name its group "${child}".`,
      );
    }
    group.running.listen((event, { reason = null }) => {
      if (event === "pickFailed" && typeof reason === "string") {
        pickFailed(reason);
      }
    });
    running.add(failure.reject);
    return {
      group: group.running,
      session: session.running,
      request,
      answer: answer.promise,
      /** The result, or the failure of anything in the graph. Then the graph is over. */
      async endWith<Result>(result: Promise<Result>): Promise<Result> {
        try {
          return await Promise.race([result, failure.promise]);
        } finally {
          running.delete(failure.reject);
          graph.stop();
        }
      },
    };
  };
  /** For what no player asks for. The request is never announced. */
  const openForServer = () => open({ for: "session", message: {} });

  const first = openForServer();
  const rules = sessionRulesSchema.parse(first.session.read("rules"));
  void first.endWith(Promise.resolve());

  return {
    rules,
    answer(asked, end) {
      const graph = open(asked);
      const ended = later<never>();
      const cut = () => ended.reject(end?.reason);
      end?.addEventListener("abort", cut, { once: true });
      if (end?.aborted) cut();
      const answered = graph.endWith(
        Promise.race([graph.answer, ended.promise]),
      );
      graph.request.announce();
      return answered.finally(() => end?.removeEventListener("abort", cut));
    },
    async unfinished() {
      const graph = openForServer();
      const found = await graph.endWith(graph.group.call("findUnfinished"));
      return unfinishedSchema.parse(found).rounds;
    },
    async finish(found) {
      const graph = openForServer();
      await graph.endWith(graph.group.call("finishRound", { found }));
    },
    stop() {
      const reason = new Error("The server was stopped.");
      for (const fail of running) fail(reason);
    },
  };
}
