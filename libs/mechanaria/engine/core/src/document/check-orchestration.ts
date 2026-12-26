import {
  fitsType,
  type ValueType,
  type Block,
  type Fields,
  type Group,
  type Offer,
  type Orchestration,
  type Parameters,
  type Problem,
  type SystemDescriptor,
  type Value,
} from "../contract/index.ts";
import { offerOf, own, type Face } from "./face.ts";
import { missingProblems, type Named } from "./missing.ts";

/** Everything that an orchestration may name. */
export interface Scope {
  readonly children: Readonly<Record<string, Face>>;
  readonly systems: readonly SystemDescriptor[];
  /** The triggers of the group that holds the orchestration. */
  readonly triggers: Group["triggers"];
  readonly orchestrations: Readonly<Record<string, Orchestration>>;
  readonly engineFields: Fields;
  /** The fields that blocks may set. */
  readonly fields: Fields;
  /** The game that holds the orchestration. A library belongs to none. */
  readonly game: Named | undefined;
}

type Report = (rule: number, at: string, message: string) => void;

/** What a path may start with besides a model field, and what is known to be inside. */
type Local = ReadonlyMap<string, Parameters | undefined>;

/** Checks that everything an orchestration names exists. */
export function orchestrationProblems(
  orchestration: Orchestration,
  at: string,
  scope: Scope,
): Problem[] {
  if ("nothing" in orchestration) return [];
  const problems: Problem[] = [];
  const report: Report = (rule, where, message) =>
    problems.push({ rule, at: `${at}/${where}`, message });

  const { on } = orchestration;
  let started: Parameters | undefined;
  if (on && "target" in on) {
    started = findEvent(on, "on", scope, report)?.with;
  } else if (on && "trigger" in on) {
    const trigger = own(scope.triggers, on.trigger);
    if (!trigger) {
      report(6, "on/trigger", `The group has no trigger "${on.trigger}".`);
    }
    started = trigger?.with;
  }
  const local = new Map([["event", started]]);
  if (on && "claims" in on) local.set("claimed", undefined);
  checkBlocks(orchestration.do, "do", local, scope, report);
  return problems;
}

function findOffer(
  target: string,
  at: string,
  scope: Scope,
  report: Report,
): Offer | undefined {
  const offer = offerOf(target, scope.children, scope.systems);
  if (!offer) {
    report(6, `${at}/target`, `There is no "${target}" to reach from here.`);
  }
  return offer;
}

function findEvent(
  { target, event }: { target: string; event: string },
  at: string,
  scope: Scope,
  report: Report,
) {
  const offer = findOffer(target, at, scope, report);
  const found = own(offer?.events, event);
  if (offer && !found) {
    report(6, `${at}/event`, `${target} has no event "${event}".`);
  }
  return found;
}

function checkBlocks(
  blocks: readonly Block[],
  at: string,
  local: Local,
  scope: Scope,
  report: Report,
): void {
  for (const [index, block] of blocks.entries()) {
    checkBlock(block, `${at}/${index}`, local, scope, report);
  }
}

function checkBlock(
  block: Block,
  at: string,
  local: Local,
  scope: Scope,
  report: Report,
): void {
  switch (block.block) {
    case "call":
      checkCall(block, at, local, scope, report);
      break;
    case "wait-for-event":
      findEvent(block, at, scope, report);
      if (block.into) checkInto(block.into, `${at}/into`, scope, report);
      break;
    case "wait-for-time":
      break;
    case "set":
      checkSet(block.field, `${at}/field`, scope, report);
      checkValue(block.to, `${at}/to`, local, scope, report);
      checkType(
        block.to,
        own(scope.fields, block.field)?.type,
        `${at}/to`,
        scope,
        report,
      );
      break;
    case "run":
      if (!own(scope.orchestrations, block.orchestration)) {
        report(
          12,
          `${at}/orchestration`,
          `The group has no orchestration "${block.orchestration}".`,
        );
      }
      break;
    case "sequence":
    case "together":
    case "first-of":
      checkBlocks(block.do, `${at}/do`, local, scope, report);
      break;
    case "if": {
      const { left, right } = block.condition;
      checkValue(left, `${at}/condition/left`, local, scope, report);
      checkValue(right, `${at}/condition/right`, local, scope, report);
      checkBlocks(block.then, `${at}/then`, local, scope, report);
      checkBlocks(block.else ?? [], `${at}/else`, local, scope, report);
      break;
    }
    case "for-each": {
      checkValue(block.in, `${at}/in`, local, scope, report);
      const taken =
        local.has(block.item) ||
        block.item === "claimed" ||
        declared(scope).some((field) => field.split(".")[0] === block.item);
      if (taken) {
        report(
          5,
          `${at}/item`,
          `"${block.item}" already means something else here.`,
        );
      }
      const inside = new Map([...local, [block.item, undefined]]);
      checkBlocks(block.do, `${at}/do`, inside, scope, report);
      break;
    }
  }
}

function checkCall(
  call: Extract<Block, { block: "call" }>,
  at: string,
  local: Local,
  scope: Scope,
  report: Report,
): void {
  const offer = findOffer(call.target, at, scope, report);
  const trigger = own(offer?.triggers, call.trigger);
  if (offer && !trigger) {
    report(
      6,
      `${at}/trigger`,
      `${call.target} has no trigger "${call.trigger}".`,
    );
  }
  for (const [name, { optional }] of Object.entries(trigger?.with ?? {})) {
    if (!optional && !own(call.with, name)) {
      report(7, `${at}/with`, `${call.trigger} needs "${name}".`);
    }
  }
  for (const [name, value] of Object.entries(call.with)) {
    const where = `${at}/with/${name}`;
    const parameter = own(trigger?.with, name);
    if (trigger && !parameter) {
      report(7, where, `${call.trigger} takes no "${name}".`);
    }
    checkValue(value, where, local, scope, report);
    checkType(value, parameter?.type, where, scope, report);
  }
  if (call.into) {
    if (!call.wait) {
      report(8, `${at}/into`, "A call that goes on has nothing to keep yet.");
    }
    checkInto(call.into, `${at}/into`, scope, report);
  }
}

function checkSet(
  field: string,
  at: string,
  { engineFields, fields }: Scope,
  report: Report,
): void {
  if (own(engineFields, field)) {
    report(10, at, `Only the engine sets "${field}".`);
  } else if (!own(fields, field)) {
    report(9, at, `Nothing declares the field "${field}".`);
  }
}

/** What an event carries is an object, so only a `data` field can keep it. */
function checkInto(
  field: string,
  at: string,
  scope: Scope,
  report: Report,
): void {
  checkSet(field, at, scope, report);
  const type = own(scope.fields, field)?.type;
  if (type && type !== "data") {
    report(2, at, `"${field}" is of the type ${type}, not data.`);
  }
}

/** Checks a fixed value. What a path gives is known only when it runs. */
function checkType(
  value: Value,
  type: ValueType | undefined,
  at: string,
  { game }: Scope,
  report: Report,
): void {
  if (!("value" in value) || !type) return;
  if (!fitsType(type, value.value)) {
    report(2, `${at}/value`, `This is not of the type ${type}.`);
  } else if (game) {
    for (const problem of missingProblems(game, type, value.value, at)) {
      report(18, problem.at, problem.message);
    }
  }
}

/** Whether a path can go on inside a value of a type. */
function holds(type: ValueType, inside: readonly string[]): boolean {
  if (inside.length === 0 || type === "data") return true;
  const [part = "", ...rest] = inside;
  return (
    type === "element" &&
    (part === "scene" || part === "element") &&
    rest.length === 0
  );
}

function declared({ engineFields, fields }: Scope): string[] {
  return [...Object.keys(engineFields), ...Object.keys(fields)];
}

function checkValue(
  value: Value,
  at: string,
  local: Local,
  scope: Scope,
  report: Report,
): void {
  if ("value" in value) return;
  const { from } = value;
  const [first = "", second, ...rest] = from.split(".");
  if (local.has(first)) {
    // The names inside a recorded event are the math's, so nothing is known of them.
    const inside = local.get(first);
    if (!inside || second === undefined) return;
    const type = own(inside, second)?.type;
    if (!type) {
      report(9, `${at}/from`, `What starts this carries no "${second}".`);
    } else if (!holds(type, rest)) {
      report(9, `${at}/from`, `"${second}" has no "${rest.join(".")}" inside.`);
    }
    return;
  }
  // `shown.win` may be declared beside `shown`, and the longer name is the one meant.
  const [field] = declared(scope)
    .filter((name) => from === name || from.startsWith(`${name}.`))
    .sort((a, b) => b.length - a.length);
  if (field === undefined) {
    report(9, `${at}/from`, `Nothing declares "${from}".`);
    return;
  }
  const type = (own(scope.engineFields, field) ?? own(scope.fields, field))
    ?.type;
  const inside = from.slice(field.length + 1);
  if (type && inside && !holds(type, inside.split("."))) {
    report(9, `${at}/from`, `"${field}" has no "${inside}" inside.`);
  }
}

/** The orchestrations that a `run` block leads back to themselves. */
export function circularRuns(
  orchestrations: Readonly<Record<string, Orchestration>>,
): string[] {
  const runs = (name: string) => {
    const orchestration = own(orchestrations, name);
    return orchestration && "do" in orchestration
      ? runsIn(orchestration.do)
      : [];
  };
  return Object.keys(orchestrations).filter((name) => {
    const seen = new Set<string>();
    const left = runs(name);
    for (let next = left.pop(); next !== undefined; next = left.pop()) {
      if (next === name) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      left.push(...runs(next));
    }
    return false;
  });
}

function runsIn(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block) => {
    if (block.block === "run") return [block.orchestration];
    if ("do" in block) return runsIn(block.do);
    if ("then" in block) return runsIn([...block.then, ...(block.else ?? [])]);
    return [];
  });
}
