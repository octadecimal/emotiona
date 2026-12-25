import { maxCellWeight } from "./independent";
import type { readSeededEvents } from "./seeded";
import { ensure, index, object } from "./wire";

export const freeSpinsVersion = 5;

export const freeSpinsFields = {
  entryThreshold: { label: "Entry threshold", min: 1, max: 15 },
  retriggerThreshold: { label: "Retrigger threshold", min: 1, max: 15 },
  initialSpins: { label: "Starting spins", min: 1, max: 4096 },
  retriggerSpins: { label: "Extra spins", min: 1, max: 4096 },
  initialMultiplier: { label: "Starting multiplier", min: 1, max: 0xffff_ffff },
  multiplierIncrement: { label: "Increase per spin", min: 0, max: 0xffff_ffff },
} as const;

export function readFreeSpins(input: unknown) {
  const wire = object(
    input,
    "modeId symbolId entryThreshold retriggerThreshold initialSpins retriggerSpins initialMultiplier multiplierIncrement",
  );
  const symbol = (value: unknown) => {
    ensure(
      typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(value),
      "Invalid Free Spins ID.",
    );
    return value;
  };
  function field(key: keyof typeof freeSpinsFields) {
    const { label, min, max } = freeSpinsFields[key];
    const value = index(wire[key]);
    ensure(
      value >= min && value <= max,
      label + " is outside its allowed range.",
    );
    return value;
  }
  const config = {
    modeId: symbol(wire.modeId),
    symbolId: symbol(wire.symbolId),
    entryThreshold: field("entryThreshold"),
    retriggerThreshold: field("retriggerThreshold"),
    initialSpins: field("initialSpins"),
    retriggerSpins: field("retriggerSpins"),
    initialMultiplier: field("initialMultiplier"),
    multiplierIncrement: field("multiplierIncrement"),
  };
  ensure(
    config.initialMultiplier + 4096 * config.multiplierIncrement <= 0xffff_ffff,
    "Free Spins multiplier can exceed the counter limit.",
  );
  return config;
}

export type FreeSpinsConfig = Readonly<ReturnType<typeof readFreeSpins>>;

type Ledger = ReturnType<typeof readSeededEvents>;
type Draw = Extract<Ledger["events"][number]["payload"], { kind: "drawn" }>;

// Validate each spin independently. The snapshot and seed determine the
// actual symbol source and thresholds when the engine regenerates the ledger.
export function verifyFreeSpins({ events, completion }: Ledger) {
  let cursor = 1;
  const peek = () => events[cursor]?.payload;
  const next = () => events[cursor++]?.payload;
  const done = () => peek()?.kind === "round-completed";

  function counter(scope: "feature" | "spin", id: string, minimum: number) {
    const state = next();
    ensure(
      state?.kind === "variable-set" &&
        state.scope === scope &&
        state.id === id &&
        state.value.type === "counter" &&
        state.value.value >= minimum,
      "Invalid Free Spins state.",
    );
    return state.value.value;
  }

  function spin(multiplier?: number) {
    ensure(next()?.kind === "spin-started", "Missing Free Spins spin.");
    const draws: Draw[] = [];
    for (let draw = peek(); draw?.kind === "drawn"; draw = peek()) {
      draws.push(draw);
      next();
    }
    const reveal = cursor;
    const grid = next();
    ensure(
      grid?.kind === "grid-revealed" || grid?.kind === "cells-revealed",
      "Missing Free Spins grid.",
    );
    ensure(
      grid.kind === "grid-revealed"
        ? draws.length === 5 &&
            draws.every(
              (draw, reel) =>
                draw.id === `reel-${reel}` &&
                draw.value === grid.stops[reel] &&
                draw.bound <= 4096,
            )
        : draws.length === 15 &&
            draws.every(
              (draw, cell) =>
                draw.id === `cell-${Math.floor(cell / 3)}-${cell % 3}` &&
                draw.bound === draws[0]?.bound &&
                draw.bound <= 128 * maxCellWeight,
            ),
      "Invalid Free Spins draws.",
    );
    const trace = next();
    ensure(
      trace?.kind === "win-rules-evaluated" &&
        trace.candidates.every(
          (win, index) => win.id === `spin-${reveal}.win-${index}`,
        ),
      "Invalid Free Spins win trace.",
    );
    if (multiplier !== undefined) {
      ensure(
        counter("spin", "current-multiplier", 1) === multiplier,
        "Invalid current Free Spins multiplier.",
      );
    }
    for (const win of trace.candidates) {
      if (win.disposition !== "accepted") continue;
      const credit = next();
      ensure(
        credit?.kind === "award-applied" &&
          credit.id === win.id &&
          credit.requested === win.amount * BigInt(multiplier ?? 1),
        "Free Spins credits disagree with the accepted trace.",
      );
      if (done() && completion === "hard-cap") return;
    }
  }

  spin();
  if (done()) return;
  ensure(next()?.kind === "feature-entered", "Missing Free Spins entry.");
  let remaining = counter("feature", "spins-remaining", 1);
  let multiplier = counter("feature", "next-multiplier", 1);
  while (remaining > 0) {
    remaining -= 1;
    ensure(
      counter("feature", "spins-remaining", 0) === remaining,
      "Free Spins must consume one spin before drawing.",
    );
    spin(multiplier);
    if (done() && completion === "hard-cap") return;
    multiplier = counter("feature", "next-multiplier", multiplier);
    const state = peek();
    if (
      state?.kind === "variable-set" &&
      state.id === "spins-remaining" &&
      state.value.type === "counter" &&
      state.value.value > remaining
    ) {
      remaining = counter("feature", "spins-remaining", remaining + 1);
    }
  }
  ensure(
    next()?.kind === "feature-exited" && done(),
    "Free Spins must exit when no spins remain.",
  );
}
