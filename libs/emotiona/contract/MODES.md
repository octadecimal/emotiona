# Mode programs v1

`modes::Program` defines structured rules for the [seeded round driver](ROUND.md).
Compile a typed Rust program once and play it against an immutable resolved
snapshot. The base mode must match the snapshot's mode. Each call gets a fresh
driver and evaluator. The program uses the driver's event types, award ledger,
seed stream, hard cap and effect budget.

## Authoring

Modes can reference a parent. A rule is a single override slot with a stable
ID. The nearest definition wins. A local `None` disables the inherited rule.
Revert removes the local entry and exposes the parent again. Detach resolves
the current effective rules into local entries and clears the parent link.
Unknown parents, missing push targets, inheritance cycles and push cycles
are compile errors. The push graph is checked even when a guard is false.

Variables declare a kind and a scope. An expression can read a declared
variable, test whether it has been set, read a draw in the current spin, or read
the exact running total. Flags support boolean operations, and counters and
amounts support checked arithmetic, equality and ordered comparison. Addition
and subtraction require matching numeric kinds. Multiplication supports two
counters or an amount and a counter. Boolean operations short-circuit. There is
no implicit coercion or default for an unset value.

## Scheduling and lifetime

Dispatch takes place at round start, spin start, reveal, feature entry and
feature return. Evaluate matching guards against the same pre-action state in
descending priority, then ascending ASCII rule ID. A dispatch must select
exactly one control. Conflicting or missing controls abort before actions run
with a mode evaluation error. Execute matched actions in rule
order and declared action order. Evaluate each action against the current state.
Finally apply the control.

- Begin spin creates a fresh spin scope and draw set, then dispatches spin start.
  Draw and reveal require an active spin. Repeated draw IDs read the most recent
  value in that spin. A reveal dispatches grid-revealed rules.
- Push clears spin state and creates a fresh feature frame. Return removes that
  frame, clears spin state, and dispatches the caller's return rules. The caller
  sees its own feature variables again.
- Reset unwinds every feature frame, records each exit, then dispatches return
  once at the base. Intermediate return rules do not execute. Return and reset
  require a feature. Finish requires the base.
- Round variables and credits survive mode transitions. A credit ID combines its
  author ID with the event sequence so the same action can pay on different
  spins. Reaching the hard cap completes immediately, even within a rule.

Compile limits are 64 modes, 16 inheritance levels, 32 effective rule slots per
mode, 16 actions per rule, and 64 variable declarations. Expressions allow
16 levels and 64 nodes each. The resolved program budget is 16,384 expression
nodes and actions combined. The driver allows up to 16 nested frames and 4,096
effects. Compilation rejects excess depth and runtime propagates invalid
scopes, unset reads, arithmetic errors, exhausted budgets and incomplete rounds
as errors. These errors have no generated outcome or return classification.

## Replay

Mode rounds record round version 1, stream version 1 and evaluator version 2.
They consume a resolved Lines snapshot whose input evaluator version remains 1.
Cyclic Lines rounds record evaluator version 1 and use the Lines math hash as
their snapshot ID.

The mode snapshot ID is SHA-256 over this byte concatenation.

```text
ASCII("emotiona-mode-round-v1") || 0x00 || u32_be(evaluatorVersion) ||
ASCII(lowercase Lines math hash) || SHA-256(compact serialized compiled program)
```

The compact program serialization contains the base ID, scoped variable
declarations sorted by scope and ID, and effective reachable modes sorted by ID
with their rules in execution order. Equivalent override and detach operations
preserve identity.

Select the replay evaluator from the recorded `evaluatorVersion`. Use the
cyclic Lines evaluator for version 1 and `CompiledProgram::play` for version 2.
For a mode replay, resolve the same Lines input and compile the same effective
program. Use the recorded seed and driver rules. Reject unsupported versions
and require the regenerated round, stream and evaluator versions and
`snapshotId` to match the record before comparing the totals and event ledger.
A Lines replay expects the Lines math hash. A mode replay expects the composite
ID above.

This library entry point can reveal Lines grids using the existing driver.
Game-specific win evaluation and the Studio feature editor are separate slices.
