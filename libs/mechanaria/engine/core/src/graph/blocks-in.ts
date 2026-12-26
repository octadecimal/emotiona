import type { Block, Orchestration, Value } from "../contract/index.ts";
import { own } from "../document/index.ts";
import type { ResolvedGroup, ResolvedModule } from "./resolve.ts";

/** An orchestration as the document has it, before anything runs. */
export interface Written {
  readonly name: string;
  readonly orchestration: Orchestration;
  readonly group: ResolvedGroup;
  /** Where the document has it, or could replace it. */
  readonly at: string;
}

/** A block, wherever it is inside others. */
export interface FoundBlock {
  readonly block: Block;
  /** The group whose orchestration it is in. */
  readonly group: ResolvedGroup;
  /** Where it is. Inside a library group, the path goes on from the link. */
  readonly at: string;
  /** What decides, before it is done, whether it is and with what. */
  readonly under: readonly string[];
  /** The path of the list that each item of a `for-each` around it comes from. */
  readonly items: Readonly<Record<string, string>>;
}

/** Every orchestration of a group and of the groups inside it, the outer ones first. */
export function orchestrationsIn(group: ResolvedGroup): Written[] {
  return [
    ...Object.keys(group.group.orchestrations).flatMap(
      (name) => written(name, group) ?? [],
    ),
    ...Object.values(group.children).flatMap((child) =>
      "group" in child ? orchestrationsIn(child) : [],
    ),
  ];
}

/** Those that answer an event of the recorded round. */
export function answersIn(group: ResolvedGroup): Written[] {
  return orchestrationsIn(group).filter(
    ({ orchestration: { on } }) => on && "round" in on,
  );
}

/**
 * Every block of an orchestration, and of what it starts itself: with a `run` block, or
 * by calling a group's own trigger. A jump goes through just these.
 */
export function blocksOf(one: Written): FoundBlock[] {
  const { orchestration, group, at } = one;
  if (!("do" in orchestration)) return [];
  return blocksIn(orchestration.do, `${at}/do`, group, new Set([one.name]));
}

/** The blocks of one branch, as `blocksOf` gives them. */
export function blocksIn(
  blocks: readonly Block[],
  at: string,
  group: ResolvedGroup,
  /** The orchestrations of this group that lead here. A circle ends at one of them. */
  running: ReadonlySet<string> = new Set(),
  under: FoundBlock["under"] = [],
  items: FoundBlock["items"] = {},
): FoundBlock[] {
  const inside = (
    more: readonly Block[],
    where: string,
    condition?: string,
    item?: FoundBlock["items"],
  ) =>
    blocksIn(
      more,
      where,
      group,
      running,
      condition === undefined ? under : [...under, condition],
      { ...items, ...item },
    );
  const started = (
    next: Written,
    path: ReadonlySet<string>,
    given: string[],
  ) =>
    "do" in next.orchestration
      ? blocksIn(next.orchestration.do, `${next.at}/do`, next.group, path, [
          ...under,
          ...given,
        ])
      : [];

  return blocks.flatMap((block, index): FoundBlock[] => {
    const here = `${at}/${index}`;
    const found = { block, group, at: here, under, items };
    switch (block.block) {
      case "run": {
        const next = written(block.orchestration, group);
        return next && !running.has(next.name)
          ? [found, ...started(next, new Set([...running, next.name]), [])]
          : [found];
      }
      case "call":
        return [
          found,
          ...answersToCall(block, group).flatMap((next) =>
            started(next, new Set([next.name]), [JSON.stringify(block.with)]),
          ),
        ];
      case "sequence":
      case "together":
      case "first-of":
        return [found, ...inside(block.do, `${here}/do`)];
      case "if": {
        const condition = JSON.stringify(block.condition);
        return [
          found,
          ...inside(block.then, `${here}/then`, condition),
          ...inside(block.else ?? [], `${here}/else`, `not ${condition}`),
        ];
      }
      case "for-each": {
        const list = "from" in block.in ? wholePath(block.in.from, items) : "";
        return [
          found,
          ...inside(block.do, `${here}/do`, JSON.stringify(block.in), {
            [block.item]: `${list}.*`,
          }),
        ];
      }
      default:
        return [found];
    }
  });
}

/** The values that a block reads, by where they are in it. */
export function valuesOf(block: Block): (readonly [at: string, Value])[] {
  switch (block.block) {
    case "call":
      return Object.entries(block.with).map(([name, value]) => [
        `with/${name}`,
        value,
      ]);
    case "set":
      return [["to", block.to]];
    case "if":
      return [
        ["condition/left", block.condition.left],
        ["condition/right", block.condition.right],
      ];
    case "for-each":
      return [["in", block.in]];
    default:
      return [];
  }
}

/** The field that a block sets, or that keeps what an event carries. */
export function fieldSetBy(block: Block): string | undefined {
  if (block.block === "set") return block.field;
  return "into" in block ? block.into : undefined;
}

/** The model fields that the answers to the recorded round may set. */
export function fieldsSetByRound(top: ResolvedGroup): string[] {
  const fields = answersIn(top)
    .flatMap(blocksOf)
    .flatMap(({ block }) => fieldSetBy(block) ?? []);
  return [...new Set(fields)];
}

/** A path that starts with an item, from the list that the item comes from. */
export function wholePath(from: string, items: FoundBlock["items"]): string {
  const [first = "", ...rest] = from.split(".");
  return [own(items, first) ?? first, ...rest].join(".");
}

function written(name: string, group: ResolvedGroup): Written | undefined {
  const orchestration = own(group.group.orchestrations, name);
  const { at, inside = "" } = group.place;
  return (
    orchestration && {
      name,
      orchestration,
      group,
      at: `${at}/orchestrations/${inside}${name}`,
    }
  );
}

/** What answers a call, when it is a group's own trigger. A module's has no blocks. */
export function answersToCall(
  { target, trigger }: Extract<Block, { block: "call" }>,
  from: ResolvedGroup,
): Written[] {
  const [first = "", ...rest] = target.split(".");
  const childOf = (of: ResolvedGroup, name: string | undefined) =>
    name === undefined ? undefined : own(of.children, name);

  let found: ResolvedGroup | ResolvedModule | undefined = childOf(from, first);
  for (const name of rest) {
    if (!found || !("group" in found)) return [];
    found = childOf(found, own(found.group.exposes.children, name));
  }
  for (let name = trigger; found && "group" in found;) {
    const { exposes, orchestrations } = found.group;
    const exposed = own(exposes.triggers, name);
    if (!exposed) {
      const group = found;
      return Object.entries(orchestrations).flatMap(([answer, { on }]) =>
        on && "trigger" in on && on.trigger === name
          ? (written(answer, group) ?? [])
          : [],
      );
    }
    found = childOf(found, exposed.child);
    name = exposed.trigger;
  }
  return [];
}
