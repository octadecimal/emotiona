import { createRunning, defineModule } from "mechanaria-engine-core/contract";
import { formatMoney } from "mechanaria-engine-core/money";
import { clock } from "mechanaria-engine-core/systems/clock";
import { audio } from "mechanaria-engine-core/systems/frontend/audio";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import descriptor from "./descriptor.json" with { type: "json" };

interface Count {
  /** Stops it where it is, and never says that it finished. */
  readonly stop: () => void;
  readonly end: () => void;
}

export const counter = defineModule(descriptor, (context, descriptor) => {
  const { model, references, settings } = context;
  const amount = settings["amount"] as string;
  const time = settings["countUpTime"] as number;
  const { now, eachFrame } = context.system(clock);
  const tick = context.system(audio).sound(references["tick"]);
  const value = context.system(stage).element(references["value"]);
  const text = value?.attachText({
    size: value.rest.height * 0.6,
    color: "#ffffff",
  });

  let shown = 0n;
  let counting: Count | undefined;

  const show = (next: bigint) => {
    shown = next;
    const session = {
      currency: model.read("session.currency") as string,
      language: model.read("session.language") as string,
    };
    text?.write(next === 0n ? "" : formatMoney(String(next), session));
  };
  const showModel = () => show(BigInt(model.read(amount) as string));

  const count = (from: bigint, to: bigint) =>
    new Promise<void>((resolve) => {
      const start = now();
      const stop = () => {
        stopFrames();
        tick?.stop();
        counting = undefined;
      };
      const end = () => {
        stop();
        resolve();
      };
      const stopFrames = eachFrame((at) => {
        const passed = at - start;
        if (passed >= time) {
          end();
          show(to);
          return;
        }
        // Whole numbers only, so that no amount is ever rounded up.
        const share = BigInt(Math.floor(passed));
        show(from + ((to - from) * share) / BigInt(Math.ceil(time)));
      });
      counting = { stop, end };
      tick?.play();
    });

  showModel();
  model.subscribe([amount], () => {
    if (!counting) showModel();
  });
  model.subscribe(["session.currency", "session.language"], () => show(shown));

  return createRunning(descriptor, () => ({
    triggers: {
      async countTo({ amount }) {
        counting?.end();
        const to = BigInt(amount as string);
        if (time > 0 && to > shown) await count(shown, to);
        else show(to);
        return { amount: amount as string };
      },
      reset() {
        counting?.end();
        show(0n);
      },
    },
    reads: { isCounting: () => counting !== undefined },
    snap() {
      counting?.stop();
      showModel();
    },
  }));
});
