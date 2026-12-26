import type { Data, Running } from "../contract/index.ts";
import type { Model } from "../model/index.ts";
import type { Clock } from "../systems/clock/index.ts";
import {
  stepsOf,
  type Begun,
  type Given,
  type Scope,
  type Step,
  type Steps,
} from "./steps.ts";

/** One running orchestration. */
export interface Run {
  /**
   * How it ended. Rejects when it failed. By then everything it touched is drawn from
   * the model, as after a cancel.
   */
  readonly done: Promise<"finished" | "cancelled">;
  /** Stops it now, and draws what it touched from the model. Does nothing once it ended. */
  readonly cancel: () => void;
  /** Cancels it. Once it ended, still draws what it touched from the model. */
  readonly snap: () => void;
}

/** Runs orchestrations in real time. All that share a model share one runner. */
export interface Runner {
  /** Starts one of the scope's orchestrations. What takes no time is done on return. */
  start(name: string, scope: Scope, given?: Given): Run;
  /**
   * Starts steps that were put together in another way. `before` gets the run before its
   * first step, so that even that step can stop it.
   */
  startSteps(steps: Steps, before?: (run: Run) => void): Run;
  /**
   * Draws these from the model, each as soon as no run has a trigger going on it. What
   * `first` stops is drawn along with them, and not one more time. Name a group before
   * what is inside it, because its own snap asks for that too. When `first` fails, all is
   * drawn as the model has it then, and the failure goes on to the caller.
   */
  snap(all: readonly Running[], first?: () => void): void;
  /**
   * Cancels every run, also those that a run started and left alone, and snaps these as
   * `snap` does. Starts no more.
   */
  stop(all?: readonly Running[]): void;
}

/** A line of blocks that runs beside others. A run has one, and more inside `together`. */
interface Branch {
  readonly parent: Branch | undefined;
  /** It finished or was cancelled. Nothing takes it further. */
  over: boolean;
  /** Gives up what it waits for. */
  stop: () => void;
}

/** Takes a branch past the step it is at. Only the first use for a step counts. */
type GoOn = (carried?: Data) => void;

/** A trigger that a run called. It is forgotten when the run ends or its branch is cancelled. */
interface Call {
  /** The branch that made it, or that waits for it after that one was cancelled. */
  by: Branch;
  readonly running: Running;
  /** The event that finishes the trigger. */
  readonly finishes: string;
  settled: boolean;
  cancelled: boolean;
  /** Only for a group's own trigger. */
  begun: Begun | undefined;
  /** What the finishing event carried, until a block has waited for it. */
  data: Data | undefined;
  waiter: { readonly branch: Branch; readonly goOn: GoOn } | undefined;
}

export function createRunner({
  model,
  clock,
  report,
}: {
  readonly model: Model;
  readonly clock: Clock;
  /** Hears of a failure that no run is left to have: a late trigger, or a snap. */
  readonly report: (failure: unknown) => void;
}): Runner {
  const calls = new Set<Call>();
  /** What a cancelled branch touched and still has to be drawn from the model. */
  const unsnapped = new Set<Running>();
  /** Above 0 while something is being stopped. Only then may the snaps begin. */
  let stopping = 0;
  /** Those that have not ended. */
  const runs = new Set<Run>();
  let stopped = false;

  const callsWithin = (branch: Branch) =>
    [...calls].filter(({ by }) => isWithin(by, branch));

  /** Snaps what is due, except a module that a run is still waiting for. */
  const snapUnused = () => {
    if (stopping > 0) return;
    for (const running of unsnapped) {
      const used = [...calls].some(
        (call) => call.running === running && !call.settled,
      );
      if (used) continue;
      unsnapped.delete(running);
      try {
        running.snap();
      } catch (failure) {
        report(failure);
      }
    }
  };

  /** Gives calls up, and has everything they touched drawn from the model. */
  const abandon = (given: readonly Call[]) => {
    stopping += 1;
    for (const call of given) {
      if (!call.begun) unsnapped.add(call.running);
      if (call.waiter) {
        // A branch that goes on waits for it, so it is that one's call from here.
        call.by = call.waiter.branch;
      } else {
        call.cancelled = true;
        calls.delete(call);
        call.begun?.snap();
      }
    }
    stopping -= 1;
    snapUnused();
  };

  const cancel = (branches: readonly Branch[]) => {
    for (const branch of branches) end(branch);
    abandon(branches.flatMap(callsWithin));
  };

  const runner: Runner = {
    start: (name, scope, given) =>
      runner.startSteps(stepsOf(name, scope, model, given)),
    snap(all, first) {
      for (const running of all) unsnapped.add(running);
      stopping += 1;
      try {
        first?.();
      } finally {
        stopping -= 1;
        snapUnused();
      }
    },
    stop(all = []) {
      stopped = true;
      runner.snap(all, () => {
        for (const run of runs) run.cancel();
      });
    },
    startSteps(steps, before) {
      if (stopped) throw new Error("Everything here has been stopped.");
      const root = createBranch();
      let settle: (how: "finished" | "cancelled") => void = () => {};
      let reject: (failure: unknown) => void = () => {};
      const done = new Promise<"finished" | "cancelled">((resolve, fail) => {
        settle = resolve;
        reject = fail;
      });

      const fail = (failure: unknown) => {
        runs.delete(run);
        // First, because a module that is drawn below may cause a cancel.
        reject(failure);
        cancel([root]);
      };

      /** Takes a branch through its steps, for as long as it is not over. */
      const follow = (branch: Branch, steps: Steps, then: () => void) => {
        const go = (data?: Data) => {
          if (branch.over) return;
          try {
            for (;;) {
              branch.stop();
              branch.stop = () => {};
              const next = steps.next(data);
              if (next.done) break;

              // A step that is done at once goes on in this loop, not in a call inside
              // a call, so that a long list cannot fill the stack.
              let starting = true;
              let gone = false;
              perform(branch, next.value, (carried) => {
                if (gone) return;
                gone = true;
                if (starting) data = carried;
                else go(carried);
              });
              starting = false;
              // The step itself may have caused a cancel, before it could be stopped.
              if (branch.over) branch.stop();
              if (!gone || branch.over) return;
            }
          } catch (failure) {
            fail(failure);
            return;
          }
          branch.over = true;
          then();
        };
        go();
      };

      const perform = (branch: Branch, step: Step, goOn: GoOn): void => {
        switch (step.do) {
          case "set":
            model.write(step.field, step.value);
            goOn();
            break;
          case "call": {
            call(branch, step, goOn);
            if (!step.wait) goOn();
            break;
          }
          case "hear": {
            const { running, event } = step;
            const made = callsWithin(root).find((earlier) =>
              isOpen(earlier, running, event),
            );
            if (made) {
              waitFor(made, branch, goOn);
              break;
            }
            branch.stop = running.listen((announced, data) => {
              if (announced === event) goOn(data);
            });
            break;
          }
          case "wait":
            branch.stop = clock.after(step.ms, () => goOn());
            break;
          case "together": {
            let left = step.branches.length;
            split(branch, step.branches, () => {
              left -= 1;
              if (left === 0) goOn();
            });
            break;
          }
          case "first-of":
            split(branch, step.branches, (branches) => {
              cancel(branches.filter(({ over }) => !over));
              goOn();
            });
            break;
        }
      };

      const split = (
        parent: Branch,
        branches: readonly Steps[],
        then: (children: readonly Branch[]) => void,
      ) => {
        const children = branches.map(() => createBranch(parent));
        parent.stop = () => children.forEach(end);
        for (const [index, steps] of branches.entries()) {
          const child = children[index];
          if (child) follow(child, steps, () => then(children));
        }
      };

      const call = (
        by: Branch,
        {
          running,
          trigger,
          data,
          finishes,
          wait,
          inside,
        }: Extract<Step, { do: "call" }>,
        goOn: GoOn,
      ) => {
        const made: Call = {
          by,
          running,
          finishes,
          settled: false,
          cancelled: false,
          begun: undefined,
          data: undefined,
          waiter: undefined,
        };
        calls.add(made);
        // The trigger may wake up another branch, which must not take this call.
        if (wait) waitFor(made, by, goOn);
        const finished = inside
          ? new Promise<Data>((resolve) => {
              inside.begin((begun) => {
                made.begun = begun;
                resolve(begun.done);
              });
            })
          : callNow(running, trigger, data);
        finished.then(
          (carried) => {
            made.settled = true;
            if (made.waiter) made.waiter.goOn(carried);
            else made.data = carried;
            snapUnused();
          },
          (failure: unknown) => {
            made.settled = true;
            if (made.cancelled) return;
            if (calls.has(made)) fail(failure);
            else report(failure);
          },
        );
        // The trigger may have caused the cancel, and gone on to move after the snap.
        if (made.cancelled) abandon([made]);
      };

      /** Waits for the end of this one call, whatever else ends with the same event. */
      const waitFor = (made: Call, branch: Branch, goOn: GoOn) => {
        if (made.data) {
          goOn(made.data);
          made.data = undefined;
          return;
        }
        made.waiter = { branch, goOn };
        branch.stop = () => {
          made.waiter = undefined;
        };
      };

      let ended: readonly Call[] = [];
      const run: Run = {
        done,
        // Once it ended there is no call left to give up, and `done` is settled.
        cancel() {
          runs.delete(run);
          cancel([root]);
          settle("cancelled");
        },
        snap() {
          run.cancel();
          abandon(ended);
        },
      };
      runs.add(run);
      before?.(run);
      follow(root, steps, () => {
        runs.delete(run);
        ended = callsWithin(root);
        for (const made of ended) calls.delete(made);
        snapUnused();
        settle("finished");
      });
      return run;
    },
  };
  return runner;
}

function createBranch(parent?: Branch): Branch {
  return { parent, over: false, stop: () => {} };
}

function end(branch: Branch): void {
  if (branch.over) return;
  branch.over = true;
  branch.stop();
}

function isWithin(branch: Branch | undefined, outer: Branch): boolean {
  for (let at = branch; at; at = at.parent) if (at === outer) return true;
  return false;
}

/** Calls a trigger at once. If that throws, it is a call that failed like any other. */
async function callNow(
  running: Running,
  trigger: string,
  data: Data,
): Promise<Data> {
  return await running.call(trigger, data);
}

/** Whether this trigger still has an end that no block has waited for. */
function isOpen(call: Call, running: Running, event: string): boolean {
  return (
    call.running === running &&
    call.finishes === event &&
    !call.waiter &&
    (!call.settled || call.data !== undefined)
  );
}
