import { withinLimit } from "../../generation/requested-budget";
import { limits } from "../contract-files";
import { templates } from "../new-game";
import { readRecipe } from "../validate";
import { profileName } from "./proposal-view";
import { failureWords } from "./failure";
import { readCreationTarget } from "./new-game-view";
import { recoveryRecipe } from "./session";
import type {
  Entry,
  Figure,
  PastProposal,
  ProposalEntry,
  SavedCard,
} from "./session";

type Decoder<T> = (value: unknown) => T | undefined;
type Fields = Record<string, Decoder<unknown>>;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

const text: Decoder<string> = (value) =>
  typeof value === "string" && value.length <= 65_536 ? value : undefined;
const bool: Decoder<boolean> = (value) =>
  typeof value === "boolean" ? value : undefined;
export const finite: Decoder<number> = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const natural: Decoder<number> = (value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;

function oneOf<const T extends readonly string[]>(
  ...choices: T
): Decoder<T[number]> {
  return (value) => choices.find((choice) => choice === value);
}

function nullable<T>(read: Decoder<T>): Decoder<T | null> {
  return (value) => (value === null ? null : read(value));
}

function list<T>(read: Decoder<T>, max = 1024): Decoder<T[]> {
  return (value) => {
    if (!Array.isArray(value) || value.length > max) return undefined;
    const result: T[] = [];
    for (const item of value) {
      const decoded = read(item);
      if (decoded === undefined) return undefined;
      result.push(decoded);
    }
    return result;
  };
}

function shape<T extends Fields>(fields: T, value: unknown) {
  const input = record(value);
  if (!input || Object.keys(input).length !== Object.keys(fields).length)
    return undefined;
  const output: Record<string, unknown> = {};
  for (const [key, read] of Object.entries(fields)) {
    if (!Object.hasOwn(input, key)) return undefined;
    const value = read(input[key]);
    if (value === undefined) return undefined;
    output[key] = value;
  }
  // Every declared field passed its decoder and only those fields are returned.
  return output as { [K in keyof T]: Exclude<ReturnType<T[K]>, undefined> };
}

const strings = list(text);
const figures = list(
  (value) => shape({ label: text, before: text, after: text }, value),
  8,
);
const proposalDisplay = (value: unknown) =>
  shape(
    {
      figures: (input) =>
        shape(
          {
            estimate: bool,
            natural: nullable(figures),
            targets: nullable(figures),
            feasible: nullable(bool),
          },
          input,
        ),
      place: nullable(oneOf("paytable", "targets")),
      what: text,
      changes: list((row) =>
        shape({ name: text, before: nullable(text), after: text }, row),
      ),
      notes: strings,
      kept: nullable(text),
      rules: strings,
      warnings: strings,
    },
    value,
  );
const rows = list((value) =>
  shape({ name: text, before: text, after: text }, value),
);
const cell = (value: unknown) =>
  shape({ modeId: text, symbolId: text, count: natural }, value);
const table = nullable((value: unknown) =>
  shape(
    {
      measure: oneOf("spins", "rtp"),
      rows: list((row) =>
        shape({ name: text, now: text, before: nullable(text) }, row),
      ),
      compared: bool,
    },
    value,
  ),
);
const figureNames = list(
  oneOf(
    "rtp",
    "hit-rate",
    "volatility",
    "target-rtp",
    "target-hit-rate",
    "target-volatility",
    "max-win",
    "lines",
    "symbols",
    "reels",
    "rows",
  ),
  11,
);
const fingerprint: Decoder<string> = (value) =>
  typeof value === "string" && /^[a-f0-9]{16}$/u.test(value)
    ? value
    : undefined;
const reference: Decoder<readonly [string, string]> = (value) => {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const pair: readonly unknown[] = value;
  const [ref, id] = pair;
  return typeof ref === "string" &&
    /^s[1-9][0-9]{0,4}$/u.test(ref) &&
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 1024
    ? [ref, id]
    : undefined;
};
const recipe: Decoder<SavedCard["reply"]> = (value) => {
  const read = readRecipe({ reply: value });
  if (!read.ok) return undefined;
  const { reply } = read;
  if (
    reply.kind === "goals" ||
    reply.kind === "choice" ||
    reply.kind === "new-game"
  )
    return reply;
};

function pastProposal(card: ProposalEntry): Omit<PastProposal, "id"> {
  const { before, after, targetsChanged, gameChanged } = card.proposal;
  const figures: Figure[] = [];
  const add = (label: string, before: string, after: string) =>
    figures.push({ label, before, after });
  if (card.status === "applied") {
    if ((gameChanged || !targetsChanged) && before.natural && after.natural) {
      const share = (value: number) => `${(value * 100).toFixed(2)}%`;
      const sigma = (value: number) => `${value.toFixed(2)}×`;
      add("Natural RTP", share(before.natural.rtp), share(after.natural.rtp));
      add(
        "Hit rate",
        share(before.natural.hitRate),
        share(after.natural.hitRate),
      );
      add(
        "Volatility σ",
        sigma(before.natural.volatility),
        sigma(after.natural.volatility),
      );
    }
    if (targetsChanged && before.targets && after.targets) {
      add("Target RTP", before.targets.rtp, after.targets.rtp);
      add("Target hit rate", before.targets.hitRate, after.targets.hitRate);
      add(
        "Volatility profile",
        profileName(before.targets.volatility),
        profileName(after.targets.volatility),
      );
    }
  }
  return {
    kind: "past-proposal",
    title: card.title,
    what: card.details.what,
    status: card.status === "waiting" ? "discarded" : card.status,
    figures,
    estimate:
      before.natural?.estimate === true || after.natural?.estimate === true,
    summary: card.summary,
  };
}

/** Project the transcript explicitly. Raw responses, routes, and draft objects never pass through. */
function body(entry: Entry) {
  const saved = recoveryRecipe(entry);
  if (saved) {
    const { kind, title, base, display, reply, refs, reasons, summary } = saved;
    return {
      kind,
      title,
      ...(base !== undefined && { base }),
      ...(display && { display }),
      reply,
      refs,
      reasons,
      summary,
    };
  }
  const { kind } = entry;
  switch (kind) {
    case "user":
      return { kind, text: entry.text, told: entry.told ?? null };
    case "info": {
      const copy = entry.failure && failureWords(entry.failure);
      const starter = Object.values(templates).find(
        ({ id }) => id === entry.starter?.id,
      );
      return {
        kind,
        text: copy?.title ?? entry.text,
        note: copy?.detail ?? entry.note ?? null,
        summary: entry.summary ?? null,
        starter: starter?.id ?? null,
      };
    }
    case "note": {
      const { title, rows, figures, estimate, rtp, natural, lock, summary } =
        entry;
      const { symbolId, modeId, count } = entry.cell;
      return {
        kind,
        title,
        rows,
        figures,
        estimate,
        rtp,
        natural,
        lock,
        summary,
        cell: { symbolId, modeId, count },
      };
    }
    case "replaced": {
      const { name, lines, figures, estimate, natural } = entry;
      return { kind, name, lines, figures, estimate, natural };
    }
    case "created-game": {
      const { name, figures, estimate, targetRtp, features, summary } = entry;
      return { kind, name, figures, estimate, targetRtp, features, summary };
    }
    case "answer": {
      const {
        title,
        brief,
        lines,
        table,
        figures,
        estimate,
        note,
        comparison,
        unmeasured,
        summary,
      } = entry;
      return {
        kind,
        title,
        brief,
        lines,
        table,
        figures,
        estimate,
        note,
        comparison,
        unmeasured,
        summary,
      };
    }
    case "handoff": {
      const { stage, budget, cut, lines, summary } = entry;
      return { kind, stage, budget, cut, lines, summary };
    }
    case "past-proposal": {
      const { title, what, status, figures, estimate, summary } = entry;
      return { kind, title, what, status, figures, estimate, summary };
    }
    case "saved-card":
      return undefined;
    case "new-game": {
      const { name, status, summary } = entry;
      if (status !== "waiting") return { kind, name, status, summary };
      return undefined;
    }
    case "proposal":
      return pastProposal(entry);
    case "choice": {
      const { title, summary, picked, choices } = entry;
      return {
        kind,
        title,
        summary,
        picked,
        labels: choices.map(({ label }) => label),
      };
    }
  }
}

export function encodeEntry(entry: Entry) {
  const value = body(entry);
  return value && { id: entry.id, cost: entry.cost ?? null, body: value };
}

export function decodeEntry(value: unknown): Entry | undefined {
  const wrapped = shape(
    { id: natural, cost: nullable(finite), body: record },
    value,
  );
  if (
    !wrapped ||
    wrapped.id === 0 ||
    wrapped.id >= Number.MAX_SAFE_INTEGER ||
    (wrapped.cost !== null && wrapped.cost < 0)
  )
    return undefined;
  const { id, cost, body: entry } = wrapped;
  const common = { id, ...(cost !== null && { cost }) };
  const { kind, ...fields } = entry;
  switch (kind) {
    case "user": {
      const data = shape({ text, told: nullable(text) }, fields);
      if (data)
        return {
          ...common,
          kind,
          text: data.text,
          ...(data.told !== null && { told: data.told }),
        };
      break;
    }
    case "info": {
      const data = shape(
        {
          text,
          note: nullable(text),
          summary: nullable(text),
          starter: nullable(text),
        },
        fields,
      );
      if (!data) break;
      const { note, summary, starter } = data;
      const template = Object.values(templates).find(
        ({ id }) => id === starter,
      );
      if (starter !== null && !template) break;
      return {
        ...common,
        kind,
        text: data.text,
        ...(note !== null && { note }),
        ...(summary !== null && { summary }),
        ...(template && { starter: template }),
      };
    }
    case "note": {
      const data = shape(
        {
          title: text,
          rows,
          figures,
          estimate: bool,
          rtp: nullable(text),
          natural: nullable(finite),
          lock: text,
          cell,
          summary: text,
        },
        fields,
      );
      if (data) return { ...common, kind, ...data };
      break;
    }
    case "replaced": {
      const data = shape(
        {
          name: text,
          lines: strings,
          figures,
          estimate: bool,
          natural: nullable(finite),
        },
        fields,
      );
      if (data) return { ...common, kind, ...data };
      break;
    }
    case "answer": {
      const data = shape(
        {
          title: text,
          brief: text,
          lines: strings,
          table,
          figures: figureNames,
          estimate: bool,
          note: nullable(text),
          comparison: nullable(text),
          unmeasured: bool,
          summary: text,
        },
        fields,
      );
      if (data) return { ...common, kind, ...data };
      break;
    }
    case "handoff": {
      const data = shape(
        {
          stage: oneOf("generate", "optimize"),
          budget: nullable(natural),
          cut: bool,
          lines: strings,
          summary: text,
        },
        fields,
      );
      if (
        data &&
        (data.budget === null ||
          (data.stage === "generate" &&
            data.budget > 0 &&
            !withinLimit(data.budget).cut))
      )
        return { ...common, kind, ...data };
      break;
    }
    case "new-game": {
      const data = shape(
        {
          name: text,
          status: oneOf("created", "created-on-home", "replaced", "discarded"),
          summary: text,
        },
        fields,
      );
      if (data) return { ...common, kind, ...data };
      break;
    }
    case "created-game": {
      const data = shape(
        {
          name: text,
          figures,
          estimate: bool,
          targetRtp: nullable(readCreationTarget),
          features: list(oneOf("Free Spins", "Hold & Spin"), 2),
          summary: text,
        },
        fields,
      );
      if (data && cost === null) return { id, kind, ...data };
      break;
    }
    case "choice": {
      const data = shape(
        {
          title: text,
          summary: text,
          picked: (value) => natural(value) ?? oneOf("none")(value),
          labels: list(text, limits.maxChoices),
        },
        fields,
      );
      if (
        !data ||
        (data.picked !== "none" && data.picked >= data.labels.length)
      )
        break;
      const { labels, ...display } = data;
      return {
        ...common,
        kind,
        ...display,
        choices: labels.map((label) => ({ label, edits: [] })),
        base: "",
        symbolIds: new Map(),
      };
    }
    case "past-proposal": {
      const data = shape(
        {
          title: text,
          what: text,
          status: oneOf("applied", "discarded", "replaced"),
          figures,
          estimate: bool,
          summary: text,
        },
        fields,
      );
      if (data) return { ...common, kind, ...data };
      break;
    }
    case "saved-card": {
      const data = shape(
        {
          title: text,
          base: nullable(fingerprint),
          display: nullable(proposalDisplay),
          reply: recipe,
          refs: list(reference),
          reasons: strings,
          summary: text,
        },
        { base: null, display: null, ...fields },
      );
      if (
        data &&
        (data.reply.kind === "new-game" || data.base !== null) &&
        new Map(data.refs).size === data.refs.length &&
        new Set(data.refs.map(([, id]) => id)).size === data.refs.length
      ) {
        const { base, display, ...rest } = data;
        return {
          ...common,
          kind,
          ...rest,
          ...(base !== null && rest.reply.kind !== "new-game" && { base }),
          ...(display !== null && rest.reply.kind === "goals" && { display }),
        };
      }
      break;
    }
  }
  return undefined;
}
