# Running an orchestration

`createRunner` runs the blocks of the game document against running modules, in real time. The blocks themselves are in `stepsOf`, which works out one step at a time and does nothing. The runner does each step. Another way to go through the same blocks, such as jumping to a point of the round, goes through the same steps and does them differently.

What an orchestration may read is in the [rules for documents](../../schemas/RULES.md#what-an-orchestration-reads). These are the rules that the documents do not say. The tests beside this file cover each one.

## Values

- A path that could start with two model fields, such as `shown` and `shown.win`, starts with the longer one.
- A position in a list is `0`, or digits that do not start with a zero.
- A path that leads nowhere fails the run. The one exception is an optional parameter of a trigger, which is then left out.
- A value that does not fit its parameter or its field fails the run.
- `above`, `at-least`, `below` and `at-most` compare two numbers or two amounts of money. Anything else fails the run.
- `for-each` keeps to the list as it was when the block started.

## Waiting

- A run ends with its last block. A trigger that it called without waiting may still be going, and is left alone.
- `wait-for-event` hears what is announced after it starts, with one exception: the event that finishes a trigger which this run called without waiting. The wait is then for the end of that call, and ends at once if the call has already finished. No other call ends it, even one that finishes with the same event.
- Such calls to one module may overlap. Each wait takes the oldest one that no wait has taken yet, whichever finishes first. A wait that is cancelled gives its call back. When every call has been taken, a wait hears the next announcement, whoever caused it.
- The branches of `together` and `first-of` start in order. When a branch of `first-of` takes no time, those after it never start.

## Groups

- A run that names a trigger or an event which a group exposes goes to the child that has it. A child that is exposed whole is that child. So all runs know a module by one `Running`, and the rules for sharing a module below hold through groups.
- A group's own trigger is a run of its own, inside the one that calls it. A cancel stops that call at once, also when another run has the same trigger going. It then draws everything that the call touched, also when it had finished.
- Its step has the steps `inside` it. A jump goes through those, because they may set fields. It does not begin them.

## Failing

- A trigger that fails ends the whole run, also inside `together` and `first-of`. It then stops as if it was cancelled, and `done` rejects. A module or a listener that fails to draw what a block set does the same.
- A trigger that fails after its run ended, and a module that fails to snap, go to `report`.
- Whoever starts a run handles its `done`.

## Cancelling

- Once `cancel` returns, no block of the run is done any more, whatever the trigger or event it waited for still does. A second cancel, or one after the end, does nothing.
- A cancelled run snaps every module and system that it called, also those whose trigger had finished. A branch that loses in `first-of` does the same for what that branch called.
- Another run, or another branch, may still have a trigger going on the same module. A snap would cut that short, and it would wait for ever. The module then snaps as soon as no such trigger is left. This also holds for a branch that waits for the end of a call which a cancelled branch made. A run that only waits for an event of the module does not hold up the snap.
- A failure that comes from a trigger after its cancel is ignored.
- A snap that comes from anywhere else also cuts a trigger short, and a run that waits for it then waits until it is cancelled. So cancel the runs before snapping their modules.
- A snap can come at any moment, also while the module announces an event. A trigger written as an async function must check for it after each wait and each announcement, before it moves anything.
