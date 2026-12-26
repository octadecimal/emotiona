import {
  createRunning,
  type Data,
  type ReferenceTarget,
  type RunningSystem,
} from "../../../contract/index.ts";
import type { Clock } from "../../clock/index.ts";
import { stage, type Stage, type StagePart } from "./contract.ts";

/** What differs between the real stage and its stand-in. */
export interface StageParts {
  readonly system: Stage;
  readonly clock: Clock;
  /** The ids of every scene that can be brought on. */
  readonly scenes: readonly string[];
  /** The scenes that are on stage from the start, front first. */
  readonly onStage: readonly string[];
  /** Shows these scenes and no others, front first. */
  arrange(onStage: readonly string[]): void;
  /** Returns every element to rest. What is attached stays. */
  rest(): void;
}

interface Motion {
  /** Stops it where it is, and never says that it finished. */
  readonly cancel: () => void;
  readonly end: () => void;
}

/** Gives a stage its triggers. A snap returns all elements to rest. */
export function runStage(parts: StageParts): RunningSystem<Stage> {
  const { system, clock } = parts;
  let onStage: readonly string[] = [];
  const motions = {
    move: new Map<StagePart, Motion>(),
    fade: new Map<StagePart, Motion>(),
  };

  const place = (scene: string, position: number) => {
    if (!parts.scenes.includes(scene)) {
      throw new Error(`There is no scene "${scene}".`);
    }
    const others = onStage.filter((id) => id !== scene);
    onStage = others.toSpliced(position, 0, scene);
    parts.arrange(onStage);
  };
  const mustBeOn = (scene: string) => {
    if (!onStage.includes(scene)) {
      throw new Error(`The scene "${scene}" is not on stage.`);
    }
  };

  /** Calls `step` with 0 to 1 as time passes. A new motion ends the one before it. */
  const animate = (
    kind: keyof typeof motions,
    part: StagePart,
    ms: number,
    step: (share: number) => void,
  ) => {
    motions[kind].get(part)?.end();
    if (!(ms > 0)) return step(1);
    return new Promise<void>((resolve) => {
      const start = clock.now();
      const cancel = clock.eachFrame((now) => {
        const share = Math.min(1, (now - start) / ms);
        step(share);
        if (share === 1) end();
      });
      const end = () => {
        cancel();
        motions[kind].delete(part);
        resolve();
      };
      motions[kind].set(part, { cancel, end });
    });
  };

  for (const scene of parts.onStage.toReversed()) place(scene, 0);

  return {
    contract: stage,
    system,
    running: createRunning(stage.descriptor, () => ({
      triggers: {
        bringOn({ scene, position }) {
          if (onStage.includes(scene as string)) {
            throw new Error(
              `The scene "${scene as string}" is already on stage.`,
            );
          }
          place(scene as string, (position as number | undefined) ?? 0);
          return { scene: scene as string };
        },
        takeOff({ scene }) {
          mustBeOn(scene as string);
          onStage = onStage.filter((id) => id !== scene);
          parts.arrange(onStage);
          return { scene: scene as string };
        },
        reorder({ scene, position }) {
          mustBeOn(scene as string);
          place(scene as string, position as number);
          return { scene: scene as string };
        },
        async move(data) {
          const [part, element] = elementOf(system, data);
          const { x, y } = part.pose;
          await animate("move", part, data["ms"] as number, (share) =>
            part.move(
              x + ((data["x"] as number) - x) * share,
              y + ((data["y"] as number) - y) * share,
            ),
          );
          return element;
        },
        async fade(data) {
          const [part, element] = elementOf(system, data);
          const { opacity } = part.pose;
          await animate("fade", part, data["ms"] as number, (share) =>
            part.fade(opacity + ((data["to"] as number) - opacity) * share),
          );
          return element;
        },
        show(data) {
          const [part, element] = elementOf(system, data);
          part.show(true);
          return element;
        },
        hide(data) {
          const [part, element] = elementOf(system, data);
          part.show(false);
          return element;
        },
      },
      reads: { scenes: () => onStage },
      snap() {
        for (const running of Object.values(motions)) {
          for (const { cancel } of running.values()) cancel();
          running.clear();
        }
        parts.rest();
      },
    })),
  };
}

function elementOf(system: Stage, { element }: Data) {
  const part = system.element(element as unknown as ReferenceTarget);
  return [part, { element: element as Data }] as const;
}
