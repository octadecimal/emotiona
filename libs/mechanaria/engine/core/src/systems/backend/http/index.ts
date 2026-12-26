import {
  createRunning,
  systemDescriptorSchema,
  type Json,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";
import type { SessionStart, SpinRequest } from "../../../wire/index.ts";

/** No module uses it. Only the orchestrations of the operator do. */
export type Http = Readonly<Record<never, never>>;

export const http: SystemContract<Http> = {
  descriptor: systemDescriptorSchema.parse({
    name: "http",
    about:
      "Brings in one request of a player and takes its answer. Each request has a graph of its own.",
    triggers: {
      answer: {
        with: {
          body: {
            type: "data",
            about: "The message that answers it, which can be an error.",
          },
        },
        finishes: "answered",
      },
    },
    events: {
      answered: {},
      sessionRequested: {
        about: "Start a session, or resume the one that is named.",
        with: { id: { type: "text", optional: true } },
      },
      spinRequested: {
        with: {
          id: { type: "text", about: "The id of the session." },
          request: {
            type: "text",
            about: "The client makes a new one for each spin.",
          },
          bet: { type: "money" },
        },
      },
    },
  }),
};

/** A request that has passed its schema. */
export type PlayerRequest =
  | { readonly for: "session"; readonly message: SessionStart }
  | { readonly for: "spin"; readonly message: SpinRequest };

export interface HttpRequest extends RunningSystem<Http> {
  /** Tells the graph. Its answer goes to `send`. */
  announce(): void;
}

/** One request, as the graph that answers it sees it. */
export function createHttpRequest(
  asked: PlayerRequest,
  send: (body: Json) => void,
): HttpRequest {
  let announce = () => {};
  let isAnswered = false;
  return {
    contract: http,
    system: {},
    running: createRunning(http.descriptor, (tell) => {
      announce = () => {
        if (asked.for === "session") {
          const { sessionId: id } = asked.message;
          tell("sessionRequested", id === undefined ? {} : { id });
        } else {
          const { sessionId: id, requestId: request, bet } = asked.message;
          tell("spinRequested", { id, request, bet });
        }
      };
      return {
        triggers: {
          answer({ body = null }) {
            if (isAnswered) throw new Error("The request has its answer.");
            isAnswered = true;
            send(body);
          },
        },
      };
    }),
    announce: () => announce(),
  };
}
