import { fraction } from "../round-contract/allocation-fraction";
import type { AllocationFraction } from "../round-contract/allocation-fraction";

export type Relation = "=" | "<=" | ">=";

interface LinearConstraint {
  coefficients: readonly AllocationFraction[];
  relation: Relation;
  value: AllocationFraction;
}

const zero = fraction(0n);
const one = fraction(1n);
const minusOne = { numerator: -1n, denominator: 1n };

function signed(numerator: bigint, denominator: bigint): AllocationFraction {
  if (denominator < 0n) return signed(-numerator, -denominator);
  if (numerator >= 0n) return fraction(numerator, denominator);
  const absolute = fraction(-numerator, denominator);
  return { ...absolute, numerator: -absolute.numerator };
}

function divide(a: AllocationFraction, b: AllocationFraction) {
  return signed(a.numerator * b.denominator, a.denominator * b.numerator);
}

function subtractProduct(
  a: AllocationFraction,
  b: AllocationFraction,
  c: AllocationFraction,
) {
  if (b.numerator === 0n || c.numerator === 0n) return a;
  const denominator = b.denominator * c.denominator;
  return signed(
    a.numerator * denominator - b.numerator * c.numerator * a.denominator,
    a.denominator * denominator,
  );
}

interface Row {
  coefficients: AllocationFraction[];
  value: AllocationFraction;
  basis: number;
}

function leavingRow(rows: readonly Row[], column: number) {
  let selected: { row: Row; ratio: AllocationFraction } | undefined;
  for (const row of rows) {
    const coefficient = row.coefficients[column] ?? zero;
    if (coefficient.numerator <= 0n) continue;
    const ratio = divide(row.value, coefficient);
    const order = selected
      ? ratio.numerator * selected.ratio.denominator -
        selected.ratio.numerator * ratio.denominator
      : -1n;
    if (
      !selected ||
      order < 0n ||
      (order === 0n && row.basis < selected.row.basis)
    ) {
      selected = { row, ratio };
    }
  }
  return selected?.row;
}

export type Reconciliation =
  | { kind: "feasible"; weights: AllocationFraction[] }
  | { kind: "infeasible" }
  | { kind: "limit" };

// Phase I simplex. Minimize the sum of artificial variables. The original
// constraints have a solution exactly when that minimum is zero.
export function solveRoundWeights(
  seeds: number,
  constraints: readonly LinearConstraint[],
): Reconciliation {
  const slackCount = constraints.filter(
    ({ relation }) => relation !== "=",
  ).length;
  const artificialStart = seeds + slackCount;
  const variables =
    artificialStart +
    constraints.filter(({ relation }) => relation !== "<=").length;
  let slack = seeds;
  let artificial = artificialStart;
  const rows: Row[] = constraints.map(({ coefficients, relation, value }) => {
    const row = Array.from(
      { length: variables },
      (_, index) => coefficients[index] ?? zero,
    );
    let basis: number;
    if (relation === "<=") {
      basis = slack++;
    } else {
      if (relation === ">=") row[slack++] = minusOne;
      basis = artificial++;
    }
    row[basis] = one;
    return { coefficients: row, value, basis };
  });

  // Bland's rule keeps degenerate pivots deterministic and prevents cycles.
  for (let step = 0; step < 512; step += 1) {
    const objective = rows.filter(({ basis }) => basis >= artificialStart);
    if (objective.every(({ value }) => value.numerator === 0n)) {
      const weights = Array<AllocationFraction>(seeds).fill(zero);
      for (const { basis, value } of rows) {
        if (basis < seeds) weights[basis] = value;
      }
      return { kind: "feasible", weights };
    }

    let entering = 0;
    for (; entering < variables; entering += 1) {
      const cost = entering >= artificialStart ? one : zero;
      const reduced = objective.reduce(
        (value, row) =>
          subtractProduct(value, row.coefficients[entering] ?? zero, one),
        cost,
      );
      if (reduced.numerator < 0n) break;
    }
    if (entering === variables) return { kind: "infeasible" };
    const pivot = leavingRow(rows, entering);
    if (!pivot) throw new Error("The round target objective must be bounded.");

    const coefficient = pivot.coefficients[entering] ?? one;
    pivot.coefficients = pivot.coefficients.map((value) =>
      divide(value, coefficient),
    );
    pivot.value = divide(pivot.value, coefficient);
    pivot.basis = entering;
    for (const row of rows) {
      const coefficient = row.coefficients[entering] ?? zero;
      if (row === pivot || coefficient.numerator === 0n) continue;
      row.coefficients = row.coefficients.map((value, column) =>
        subtractProduct(value, coefficient, pivot.coefficients[column] ?? zero),
      );
      row.value = subtractProduct(row.value, coefficient, pivot.value);
    }
  }
  return { kind: "limit" };
}
