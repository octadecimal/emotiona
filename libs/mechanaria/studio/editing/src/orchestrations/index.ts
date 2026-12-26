// Every orchestration of the game as blocks that can be read, in words made from the data.
import type {
  Block,
  Offer,
  Orchestration,
  Value,
} from "mechanaria-engine-core/contract";
import { faceOfGroup, offerOf, own } from "mechanaria-engine-core/document";
import {
  orchestrationsIn,
  type ResolvedGroup,
  type ResolvedModule,
  type Written,
} from "mechanaria-engine-core/graph";
import { formatMoney } from "mechanaria-engine-core/money";
import { orchestrationOverrides } from "../controls/index.ts";
import type { DocumentState, ModuleNode } from "../document/index.ts";
import { nodeAt } from "../reading/index.ts";
import { eventWords } from "../round/index.ts";
import type { SampleRound } from "../rounds/index.ts";

export type BlockKind = Block["block"];

/** A piece of a block's row: a plain word, or something the data names. */
export type Word = { readonly verb: string } | { readonly code: string };

export interface Branch {
  /** As in "branch 1" or "else". Missing when the block has one list. */
  readonly label?: string;
  readonly blocks: readonly BlockView[];
}

export interface TargetView {
  /** As the block writes it. */
  readonly name: string;
  readonly kind: "module" | "group" | "system";
  /** The descriptor's name for it. */
  readonly title: string;
}

/** What one kind of block says about itself, beyond its row. */
export type BlockDetail =
  | {
      readonly kind: "call";
      readonly target: TargetView;
      /** As in `countTo(amount)`. */
      readonly signature: string;
      /** The values passed, as the row writes them. */
      readonly args: string;
      /** The same with each parameter's name. */
      readonly named: string;
      /** The event that means the trigger finished. */
      readonly finishes: string;
      readonly wait: boolean;
      readonly into?: string;
    }
  | {
      readonly kind: "wait-for-event";
      readonly event: string;
      readonly into?: string;
    }
  | { readonly kind: "wait-for-time"; readonly ms: number }
  | { readonly kind: "set"; readonly field: string; readonly to: string }
  | { readonly kind: "run"; readonly at?: string; readonly title: string }
  | { readonly kind: "if"; readonly condition: string }
  | { readonly kind: "for-each"; readonly item: string; readonly list: string }
  | {
      readonly kind: "sequence" | "together" | "first-of";
      /** How many branches, or steps of a sequence. */
      readonly count: number;
    };

export interface BlockView {
  /** Where the document holds it. A selected block is named by this. */
  readonly at: string;
  readonly words: readonly Word[];
  /** What the row says after its words, such as whether it waits. */
  readonly then?: string;
  readonly branches: readonly Branch[];
  readonly detail: BlockDetail;
}

export interface Start {
  /** As in "wins evaluated", `input.spinPressed` or `clear()`. */
  readonly on: string;
  /** Whether the math records it. Others start outside the round. */
  readonly round: boolean;
}

export interface OrchestrationView {
  readonly at: string;
  readonly title: string;
  /** Missing when only a `run` block starts it. */
  readonly start?: Start;
  /** Missing for the main phase. */
  readonly phase?: "before" | "after";
  /** The events that follow directly and are presented here too. */
  readonly claims: readonly string[];
  readonly modes: readonly string[];
  /** The group it is in. Missing for the game's own. */
  readonly group?: string;
  readonly overridden: boolean;
  /** The event is answered with nothing, on purpose. */
  readonly nothing: boolean;
  readonly blocks: readonly BlockView[];
  /** How many blocks there are, inside others too. */
  readonly count: number;
}

export interface Orchestrations {
  readonly byAt: ReadonlyMap<string, OrchestrationView>;
  /** Each block with the orchestration that holds it. */
  readonly blocks: ReadonlyMap<
    string,
    { readonly block: BlockView; readonly orchestration: OrchestrationView }
  >;
}

type Session = SampleRound["session"] | undefined;

const comparisons = {
  equal: "==",
  "not-equal": "!=",
  above: ">",
  "at-least": ">=",
  below: "<",
  "at-most": "<=",
} as const;

/** What a mode is called. */
function modeName(mode: string): string {
  if (mode === "base") return "Base game";
  const spaced = mode.replaceAll("-", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function claimsOf(orchestration: Orchestration): readonly string[] {
  if (!("do" in orchestration)) return [];
  const { on } = orchestration;
  return on && "claims" in on ? (on.claims ?? []) : [];
}

const cache = new WeakMap<DocumentState["reading"], Orchestrations>();

/** Worked out once for each reading of the document. */
export function readOrchestrations(
  { game, reading }: Pick<DocumentState, "game" | "reading">,
  session?: Session,
): Orchestrations {
  const known = cache.get(reading);
  if (known) return known;

  const { graph, world, math, top } = reading;
  const written = orchestrationsIn(graph);
  const groups = new Map<string, { title: string; node: ModuleNode }>();
  const overridden = new Set<string>();
  (function visit(node: ModuleNode) {
    if (node.kind === "module") return;
    const replaced = orchestrationOverrides(game, graph, node).map(
      ([name]) => name,
    );
    for (const { at } of node.orchestrations) {
      if (node !== top) groups.set(at, { title: node.title, node });
      if (replaced.some((name) => at.endsWith(`/${name}`))) overridden.add(at);
    }
    node.children.forEach(visit);
  })(top);

  const byAt = new Map<string, OrchestrationView>();
  const blocks = new Map<
    string,
    { block: BlockView; orchestration: OrchestrationView }
  >();

  for (const one of written) {
    const { at, orchestration } = one;
    const found: BlockView[] = [];
    const view =
      "do" in orchestration
        ? listOf(orchestration.do, `${at}/do`, one, found)
        : [];
    const on = "on" in orchestration ? orchestration.on : undefined;
    const phase = "phase" in orchestration ? orchestration.phase : "main";
    const group = groups.get(at);
    const entry: OrchestrationView = {
      at,
      title: orchestration.title,
      ...(on && { start: startOf(on, one) }),
      ...(phase !== "main" && { phase }),
      claims: claimsOf(orchestration).map((kind) => eventWords(kind).name),
      modes:
        on && "round" in on && math.events.some((kind) => kind === on.round)
          ? math.modes.map(modeName)
          : [],
      ...(group && { group: group.title }),
      overridden: overridden.has(at),
      nothing: !("do" in orchestration),
      blocks: view,
      count: found.length,
    };
    byAt.set(at, entry);
    for (const block of found) {
      blocks.set(block.at, { block, orchestration: entry });
    }
  }

  const result = { byAt, blocks };
  cache.set(reading, result);
  return result;

  function startOf(
    on: NonNullable<Orchestration["on"]>,
    { group }: Written,
  ): Start {
    if ("round" in on) return { on: eventWords(on.round).name, round: true };
    if ("target" in on) {
      return { on: `${on.target}.${on.event}`, round: false };
    }
    const trigger = own(group.group.triggers, on.trigger);
    return {
      on: `${on.trigger}(${Object.keys(trigger?.with ?? {}).join(", ")})`,
      round: false,
    };
  }

  function listOf(
    list: readonly Block[],
    at: string,
    owner: Written,
    found: BlockView[],
  ): BlockView[] {
    return list.map((block, index) =>
      blockOf(block, `${at}/${index}`, owner, found),
    );
  }

  /** A branch of several steps is a sequence in the data, and a list on screen. */
  function branchOf(
    block: Block,
    at: string,
    owner: Written,
    found: BlockView[],
    label: string,
  ): Branch {
    return {
      label,
      blocks:
        block.block === "sequence"
          ? listOf(block.do, `${at}/do`, owner, found)
          : [blockOf(block, at, owner, found)],
    };
  }

  function blockOf(
    block: Block,
    at: string,
    owner: Written,
    found: BlockView[],
  ): BlockView {
    const made = (
      words: readonly Word[],
      detail: BlockDetail,
      more: { then?: string; branches?: readonly Branch[] } = {},
    ): BlockView => ({
      at,
      words,
      detail,
      branches: more.branches ?? [],
      ...(more.then !== undefined && { then: more.then }),
    });
    const keep = (view: BlockView) => {
      found.push(view);
      return view;
    };
    const list = (blocks: readonly Block[], where: string) =>
      listOf(blocks, where, owner, found);

    switch (block.block) {
      case "call": {
        const offer = offerFor(block.target, owner.group);
        const trigger = own(offer?.triggers, block.trigger);
        const values = Object.entries(block.with).map(
          ([name, value]) =>
            [
              name,
              valueText(value, own(trigger?.with, name)?.type === "money"),
            ] as const,
        );
        const args = values.map(([, text]) => text).join(", ");
        const finishes = trigger?.finishes ?? "";
        const kept = block.into ? `, keep it in ${block.into}` : "";
        return keep(
          made(
            [
              { verb: "call" },
              { code: `${block.target}.${block.trigger}(${args})` },
            ],
            {
              kind: "call",
              target: targetView(block.target, owner.group),
              signature: `${block.trigger}(${Object.keys(trigger?.with ?? {}).join(", ")})`,
              args,
              named: values
                .map(([name, text]) => `${name}: ${text}`)
                .join(", "),
              finishes,
              wait: block.wait,
              ...(block.into && { into: block.into }),
            },
            {
              then: block.wait ? `wait for ${finishes}${kept}` : "continue",
            },
          ),
        );
      }
      case "wait-for-event": {
        const event = `${block.target}.${block.event}`;
        return keep(
          made(
            [{ verb: "wait for" }, { code: event }],
            {
              kind: "wait-for-event",
              event,
              ...(block.into && { into: block.into }),
            },
            block.into ? { then: `keep it in ${block.into}` } : {},
          ),
        );
      }
      case "wait-for-time":
        return keep(
          made([{ verb: "wait" }, { code: `${block.ms} ms` }], {
            kind: "wait-for-time",
            ms: block.ms,
          }),
        );
      case "set": {
        const to = valueText(
          block.to,
          reading.fields[block.field]?.type === "money",
        );
        return keep(
          made(
            [
              { verb: "set" },
              { code: block.field },
              { verb: "to" },
              { code: to },
            ],
            { kind: "set", field: block.field, to },
          ),
        );
      }
      case "run": {
        const next = written.find(
          (one) =>
            one.group === owner.group && one.name === block.orchestration,
        );
        const title = next?.orchestration.title ?? block.orchestration;
        return keep(
          made([{ verb: "run" }, { code: title }], {
            kind: "run",
            title,
            ...(next && { at: next.at }),
          }),
        );
      }
      case "if": {
        const { left, is, right } = block.condition;
        const condition = `${valueText(left)} ${comparisons[is]} ${valueText(right)}`;
        const then = list(block.then, `${at}/then`);
        const otherwise = block.else && list(block.else, `${at}/else`);
        return keep(
          made(
            [{ verb: "if" }, { code: condition }],
            { kind: "if", condition },
            {
              branches: otherwise
                ? [
                    { label: "then", blocks: then },
                    { label: "else", blocks: otherwise },
                  ]
                : [{ blocks: then }],
            },
          ),
        );
      }
      case "for-each": {
        const from = valueText(block.in);
        return keep(
          made(
            [
              { verb: "for each" },
              { code: block.item },
              { verb: "in" },
              { code: from },
            ],
            { kind: "for-each", item: block.item, list: from },
            { branches: [{ blocks: list(block.do, `${at}/do`) }] },
          ),
        );
      }
      case "sequence":
        return keep(
          made(
            [{ verb: "in order" }],
            { kind: "sequence", count: block.do.length },
            {
              then: "one after another",
              branches: [{ blocks: list(block.do, `${at}/do`) }],
            },
          ),
        );
      case "together":
      case "first-of": {
        const branches = block.do.map((one, index) =>
          branchOf(
            one,
            `${at}/do/${index}`,
            owner,
            found,
            `branch ${index + 1}`,
          ),
        );
        const together = block.block === "together";
        return keep(
          made(
            [{ verb: together ? "together" : "first of" }],
            { kind: block.block, count: block.do.length },
            {
              then: together
                ? "go on when all have finished"
                : "the first to finish wins, the rest are cancelled",
              branches,
            },
          ),
        );
      }
    }
  }

  /** A path as it is written, or a fixed value as a person reads it. */
  function valueText(value: Value, money = false): string {
    if ("from" in value) return value.from;
    const fixed = value.value;
    if (money && typeof fixed === "string" && session) {
      const amount = /^(0|[1-9][0-9]*)$/.test(fixed)
        ? formatMoney(fixed, session)
        : "";
      if (amount) return amount;
    }
    return JSON.stringify(fixed);
  }

  function childOf(
    target: string,
    group: ResolvedGroup,
  ): ResolvedGroup | ResolvedModule | undefined {
    const [first = "", ...rest] = target.split(".");
    let found = own(group.children, first);
    for (const name of rest) {
      if (!found || !("group" in found)) return undefined;
      found = own(
        found.children,
        own(found.group.exposes.children, name) ?? "",
      );
    }
    return found;
  }

  function offerFor(target: string, group: ResolvedGroup): Offer | undefined {
    const child = childOf(target, group);
    if (child) {
      return "library" in child
        ? child.library.descriptor
        : faceOfGroup(child.group, world);
    }
    return offerOf(target, {}, world.systems);
  }

  function targetView(name: string, group: ResolvedGroup): TargetView {
    const child = childOf(name, group);
    if (!child) return { name, kind: "system", title: name };
    return {
      name,
      kind: "library" in child ? "module" : "group",
      title: nodeAt(top, child.place.path)?.title ?? name,
    };
  }
}
