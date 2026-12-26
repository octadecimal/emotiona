import type { Problem } from "../contract/index.ts";
import {
  answersIn,
  answersToCall,
  blocksIn,
  blocksOf,
  fieldSetBy,
  valuesOf,
  type FoundBlock,
  type ResolvedGroup,
  type Written,
} from "../graph/index.ts";

const readsWhatIsKept = 55;
const branchesAgree = 56;
const oneAtATime = 57;

/**
 * Where a jump may end with another model than the walk. A jump calls nothing and waits
 * for nothing. So it keeps nothing of an event, takes the first branch of a `first-of`,
 * and does one after the other what the walk does at the same time.
 */
export function jumpWarnings(top: ResolvedGroup): Problem[] {
  const answers = answersIn(top);
  const all = answers.flatMap(blocksOf);
  const kept = all.flatMap(({ block }) =>
    "into" in block && block.into ? [block.into] : [],
  );
  return [
    ...all.flatMap((found) => [
      ...keptProblems(found, kept),
      ...branchProblems(found),
      ...callProblems(found),
    ]),
    ...sameTimeProblems(answers),
  ];
}

/** Between the answers to one thing in one phase, which all run at the same time. */
function sameTimeProblems(answers: readonly Written[]): Problem[] {
  const lines = new Map<string, Line[]>();
  for (const one of answers) {
    if (!("do" in one.orchestration)) continue;
    const { on, phase } = one.orchestration;
    const when = JSON.stringify([on && "round" in on ? on.round : "", phase]);
    const line = { at: one.at, ...effectsOf(blocksOf(one)) };
    lines.set(when, [...(lines.get(when) ?? []), line]);
  }
  return [...lines.values()].flatMap(clashes);
}

/** What some blocks do to the model. */
interface Effects {
  /** By field, the values it is set to, each with what decides whether it is. */
  readonly sets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly reads: readonly string[];
}

/** One of several things that run at the same time. */
interface Line extends Effects {
  readonly at: string;
}

function effectsOf(blocks: readonly FoundBlock[]): Effects {
  const sets = new Map<string, Set<string>>();
  for (const { block, under } of blocks) {
    const field = fieldSetBy(block);
    if (field === undefined) continue;
    const to = JSON.stringify([block.block === "set" ? block.to : "", under]);
    sets.set(field, (sets.get(field) ?? new Set()).add(to));
  }
  return { sets, reads: blocks.flatMap(readsOf) };
}

/** The paths that a block reads. Those into an event or an item fit no field. */
function readsOf({ block }: FoundBlock): string[] {
  return valuesOf(block).flatMap(([, value]) =>
    "from" in value ? [value.from] : [],
  );
}

const isIn = (path: string, field: string) =>
  path === field || path.startsWith(`${field}.`);

function keptProblems(found: FoundBlock, kept: readonly string[]): Problem[] {
  const field = kept.find((one) =>
    readsOf(found).some((path) => isIn(path, one)),
  );
  if (field === undefined) return [];
  return [
    {
      rule: readsWhatIsKept,
      at: found.at,
      message: `This reads "${field}", which keeps what an event carried. A jump has no such event, so it reads what was there before the round.`,
    },
  ];
}

function linesOf({ block, at, group }: FoundBlock): Line[] {
  if (!("do" in block)) return [];
  return block.do.map((branch, index) => ({
    at: `${at}/do/${index}`,
    ...effectsOf(blocksIn([branch], `${at}/do`, group)),
  }));
}

function branchProblems(found: FoundBlock): Problem[] {
  if (found.block.block === "together") return clashes(linesOf(found));
  if (found.block.block !== "first-of") return [];
  const lines = linesOf(found);
  const [first, ...others] = lines.map(({ sets }) => written(sets));
  const same = others.every((other) => other === first);
  const once = lines.every(({ sets }) =>
    [...sets.values()].every(({ size }) => size === 1),
  );
  const unread = !lines.some(({ reads }) =>
    lines.some((other) => readOf(other, reads) !== undefined),
  );
  if (same && once && unread) return [];
  return [
    {
      rule: branchesAgree,
      at: found.at,
      message:
        "The branches set fields differently. A jump always takes the first one, whichever ended first in the walk.",
    },
  ];
}

function written(sets: Effects["sets"]): string {
  return JSON.stringify(
    [...sets].map(([field, values]) => [field, ...values].join(" ")).sort(),
  );
}

/** A field that these set, and one of the paths reads. */
function readOf({ sets }: Effects, reads: readonly string[]) {
  return [...sets.keys()].find((field) =>
    reads.some((path) => isIn(path, field)),
  );
}

/** A field that one line sets, while another sets or reads it. */
function clashes(lines: readonly Line[]): Problem[] {
  return lines.flatMap((later, index) =>
    lines.slice(0, index).flatMap((earlier): Problem[] => {
      const field =
        [...later.sets.keys()].find((name) => earlier.sets.has(name)) ??
        readOf(later, earlier.reads) ??
        readOf(earlier, later.reads);
      if (field === undefined) return [];
      return [
        {
          rule: oneAtATime,
          at: later.at,
          message: `"${field}" is set here or at ${earlier.at}, and used by both at the same time. A jump does this one last.`,
        },
      ];
    }),
  );
}

/** What answers a group's own trigger, and that trigger when nobody waits for it. */
function callProblems({ block, at, group }: FoundBlock): Problem[] {
  if (block.block !== "call") return [];
  const answers = answersToCall(block, group);
  const problems = sameTimeProblems(answers);
  const { sets } = effectsOf(answers.flatMap(blocksOf));
  if (block.wait || sets.size === 0) return problems;
  return [
    ...problems,
    {
      rule: oneAtATime,
      at,
      message: `This goes on while "${block.target}" sets ${[...sets.keys()].join(", ")}. A jump sets it first.`,
    },
  ];
}
