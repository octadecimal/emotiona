import { createRunning, defineModule } from "mechanaria-engine-core/contract";
import { audio } from "mechanaria-engine-core/systems/frontend/audio";
import { input } from "mechanaria-engine-core/systems/frontend/input";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import { choicesAround } from "./choices.ts";
import descriptor from "./descriptor.json" with { type: "json" };

/** How far the face goes down while it is held, in scene pixels. */
const depth = 6;
const opacityWhenOff = 0.4;

export const button = defineModule(descriptor, (context, descriptor) => {
  const { model, references, settings } = context;
  const setting = (name: string) => settings[name] as string;
  const step = setting("step");
  const face = context.system(stage).element(references["face"]);

  const press = references["press"];
  const click = press && context.system(audio).sound(press);

  const choices = () =>
    choicesAround(
      model.read(setting("choices")),
      model.read(setting("choice")) as string,
    );
  /** What a press carries. Undefined when there is nothing to step to. */
  const carried = () => {
    if (step === "none") return {};
    const { next, previous } = choices();
    const choice = step === "next" ? next : previous;
    return choice === undefined ? undefined : { choice };
  };
  const isOn = () => {
    const lifecycle = model.read("lifecycle");
    const isActive =
      lifecycle === "idle" ||
      (lifecycle === "presenting" &&
        setting("activeWhile") === "idle-and-presenting");
    return isActive && carried() !== undefined;
  };

  return createRunning(descriptor, (announce) => {
    let isHeld = false;
    const place = () => {
      face?.move(0, isHeld ? depth : 0);
      face?.fade(isOn() ? 1 : opacityWhenOff);
    };
    const root = references["root"];
    const pressable =
      root &&
      context.system(input).watch(root, {
        held(is) {
          isHeld = is;
          place();
        },
        pressed() {
          // The model may have changed since this was drawn.
          if (!isOn()) return;
          click?.play();
          announce("pressed", carried());
        },
      });
    /** Also drops a press under way, which was meant for what the button was before. */
    const draw = () => {
      pressable?.set({ name: context.word(setting("name")), on: isOn() });
      place();
    };
    draw();
    model.subscribe(["lifecycle", "session.language"], draw);

    if (step !== "none") {
      model.subscribe([setting("choices"), setting("choice")], () => {
        draw();
        const { instead } = choices();
        if (instead !== undefined) announce("choiceLost", { choice: instead });
      });
    }
    return {
      triggers: {},
      snap() {
        click?.stop();
        draw();
      },
    };
  });
});
