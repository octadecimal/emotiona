import type { Problem } from "../contract/index.ts";
import type { Candidate, RecordedRound } from "./round.ts";

/** Rules 19 to 21, which a JSON Schema cannot express. */
export function roundProblems({ events, total }: RecordedRound): Problem[] {
  const problems: Problem[] = [];
  const report = (rule: number, at: string, message: string) =>
    problems.push({ rule, at, message });

  let running = 0n;
  let candidates: readonly Candidate[] = [];
  const paid = new Set<string>();

  for (const [position, event] of events.entries()) {
    const at = `events/${position}`;
    const { payload } = event;

    if (event.sequence !== position) {
      report(19, `${at}/sequence`, `This event is number ${position}.`);
    }
    const first = position === 0;
    const last = position === events.length - 1;
    if (
      first !== (payload.kind === "round-started") ||
      last !== (payload.kind === "round-completed")
    ) {
      report(
        19,
        `${at}/payload/kind`,
        "A round starts with `round-started` and ends with `round-completed`.",
      );
    }

    running += BigInt(event.delta);
    if (BigInt(event.runningTotal) !== running) {
      report(20, `${at}/runningTotal`, `The deltas so far make ${running}.`);
      running = BigInt(event.runningTotal);
    }

    if (payload.kind === "win-rules-evaluated") {
      candidates = payload.candidates;
      paid.clear();
    }
    if (payload.kind === "award-applied") {
      const win = candidates.find(
        ({ id, disposition }) =>
          id === payload.id && disposition === "accepted",
      );
      if (!win || paid.has(payload.id)) {
        report(
          21,
          `${at}/payload/id`,
          `No recorded win "${payload.id}" is waiting to be paid.`,
        );
      }
      paid.add(payload.id);
    }
  }

  if (BigInt(total) !== running) {
    report(20, "total", `The events pay ${running}.`);
  }
  return problems;
}
