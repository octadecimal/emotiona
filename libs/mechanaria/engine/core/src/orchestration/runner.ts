import type { Data, Running } from "../contract/index.ts";
import type { Model } from "../model/index.ts";
import type { Clock } from "../systems/clock/index.ts";
import {
  stepsOf,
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
}

/** Runs orchestrations in real time. All that share a model share one runner. */
export interface Runner {
  /** Starts one of the scope's orchestrations. What takes no time is done on return. */
  start(name: string, scope: Scope, given?: Given): Run;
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

  const callsWithin = (branch: Branch) =>
    [...calls].filter(({ by }) => isWithin(by, branch));

  const forget = (call: Call) => {
    call.finish?.stop();
    calls.delete(call);
  };

  /** Snaps what is due, except a module that a run is still waiting for. */
  const snapUnused = () => {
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

  const cancel = (branches: readonly Branch[]) => {
    for (const branch of branches) end(branch);
    for (const call of branches.flatMap(callsWithin)) {
      call.cancelled = true;
      forget(call);
      unsnapped.add(call.running);
    }
    snapUnused();
  };

  return {
    start(name, scope, given) {
      const root = createBranch();
      let settle: (how: "finished" | "cancelled") => void = () => {};
      let reject: (failure: unknown) => void = () => {};
      const done = new Promise<"finished" | "cancelled">((resolve, fail) => {
        settle = resolve;
        reject = fail;
      });

      const fail = (failure: unknown) => {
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
        }: Extract<Step, { do: "call" }>,
        goOn: (data: Data) => void,
      ) => {
        const made: Call = {
          by,
          running,
          settled: false,
          cancelled: false,
          finish: wait ? undefined : listenFor(running, finishes),
        };
        calls.add(made);
        running.call(trigger, data).then(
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
        // The trigger may have caused the cancel, and gone on to move after the snap.
        if (made.cancelled) {
          unsnapped.add(running);
          snapUnused();
        }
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

      follow(root, stepsOf(name, scope, model, given), () => {
        callsWithin(root).forEach(forget);
        snapUnused();
        settle("finished");
      });

      return {
        done,
        // Once it ended there is no call left to give up, and `done` is settled.
        cancel() {
          cancel([root]);
          settle("cancelled");
        },
      };
    },
  };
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
