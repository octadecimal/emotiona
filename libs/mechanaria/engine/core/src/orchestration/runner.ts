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
  /** Draws these from the model, each as soon as no run has a trigger going on it. */
  snap(all: readonly Running[]): void;
  /** Cancels every run, also those that a run started and left alone. Starts no more. */
  stop(): void;
}

/** A line of blocks that runs beside others. A run has one, and more inside `together`. */
interface Branch {
  readonly parent: Branch | undefined;
  /** It finished or was cancelled. Nothing takes it further. */
  over: boolean;
  /** Gives up what it waits for. */
  stop: () => void;
}

/** A trigger that a run called. It is forgotten when the run ends or its branch is cancelled. */
interface Call {
  readonly by: Branch;
  readonly running: Running;
  settled: boolean;
  cancelled: boolean;
  /** Only for a call that nothing waited for, until a `wait-for-event` asks for it. */
  finish: Finish | undefined;
  /** Only for a group's own trigger. */
  begun: Begun | undefined;
}

interface Finish {
  readonly event: string;
  /** What the event carried, once it was announced. */
  data: Data | undefined;
  readonly stop: () => void;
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

  const forget = (call: Call) => {
    call.finish?.stop();
    calls.delete(call);
  };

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
      call.cancelled = true;
      forget(call);
      if (call.begun) call.begun.snap();
      else unsnapped.add(call.running);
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
    snap(all) {
      for (const running of all) unsnapped.add(running);
      snapUnused();
    },
    stop() {
      stopped = true;
      stopping += 1;
      for (const run of runs) run.cancel();
      stopping -= 1;
      snapUnused();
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
        cancel([root]);
        reject(failure);
      };

      /** Takes a branch through its steps, for as long as it is not over. */
      const follow = (branch: Branch, steps: Steps, then: () => void) => {
        let turn = 0;
        const go = (data?: Data) => {
          if (branch.over) return;
          turn += 1;
          const mine = turn;
          try {
            for (;;) {
              const next = steps.next(data);
              if (next.done) break;
              data = undefined;
              // Whatever a step waits for can take the branch further only once.
              const goOn = (carried?: Data) => {
                if (turn === mine) go(carried);
              };
              if (perform(branch, next.value, goOn) === "waits") return;
              if (branch.over) return;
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

      const perform = (
        branch: Branch,
        step: Step,
        goOn: (data?: Data) => void,
      ): "done" | "waits" => {
        switch (step.do) {
          case "set":
            model.write(step.field, step.value);
            return "done";
          case "call":
            call(branch, step, goOn);
            return step.wait ? "waits" : "done";
          case "hear":
            hear(branch, step, goOn);
            return "waits";
          case "wait":
            branch.stop = clock.after(step.ms, () => goOn());
            return "waits";
          case "together": {
            let left = step.branches.length;
            split(branch, step.branches, () => {
              left -= 1;
              if (left === 0) goOn();
            });
            return "waits";
          }
          case "first-of":
            split(branch, step.branches, (branches) => {
              cancel(branches.filter(({ over }) => !over));
              goOn();
            });
            return "waits";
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
        goOn: (data: Data) => void,
      ) => {
        const made: Call = {
          by,
          running,
          settled: false,
          cancelled: false,
          finish: wait ? undefined : listenFor(running, finishes),
          begun: undefined,
        };
        calls.add(made);
        const settleWith = (done: Promise<Data>) =>
          done.then(
            (carried) => {
              made.settled = true;
              if (wait) goOn(carried);
              snapUnused();
            },
            (failure: unknown) => {
              made.settled = true;
              if (made.cancelled) return;
              if (calls.has(made)) fail(failure);
              else report(failure);
            },
          );
        if (inside) {
          inside.begin((begun) => {
            made.begun = begun;
            void settleWith(begun.done);
          });
        } else {
          void settleWith(running.call(trigger, data));
        }
        // The trigger may have caused the cancel, and gone on to move after the snap.
        if (made.cancelled) abandon([made]);
      };

      const hear = (
        branch: Branch,
        { running, event }: Extract<Step, { do: "hear" }>,
        goOn: (data: Data) => void,
      ) => {
        const earlier = callsWithin(root).find(
          (made) => made.running === running && made.finish?.event === event,
        );
        const finish = earlier?.finish;
        if (earlier) {
          finish?.stop();
          earlier.finish = undefined;
        }
        if (finish?.data) {
          goOn(finish.data);
          return;
        }
        const stop = running.listen((announced, data) => {
          if (announced !== event) return;
          stop();
          goOn(data);
        });
        branch.stop = stop;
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
        ended.forEach(forget);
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
  branch.over = true;
  branch.stop();
}

function isWithin(branch: Branch | undefined, outer: Branch): boolean {
  for (let at = branch; at; at = at.parent) if (at === outer) return true;
  return false;
}

/** Listens for the event that finishes a trigger, from before the trigger is called. */
function listenFor(running: Running, event: string): Finish {
  const stop = running.listen((announced, data) => {
    if (announced !== event) return;
    finish.data = data;
    stop();
  });
  const finish: Finish = { event, data: undefined, stop };
  return finish;
}
