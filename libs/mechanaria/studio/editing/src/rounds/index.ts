import type { RoundAnswer, Session } from "mechanaria-engine-core/wire";

/** A recorded round that the preview plays. */
export interface SampleRound {
  readonly id: string;
  readonly title: string;
  readonly session: Readonly<
    Pick<Session, "balance" | "currency" | "language" | "rules">
  >;
  readonly answer: Readonly<Extract<RoundAnswer, { outcome: "settled" }>>;
}
