import {
  createRunning,
  type Running,
  type RunningSystem,
  type Sound as BankSound,
} from "../../../contract/index.ts";
import { own } from "../../../document/index.ts";
import { audio, type Audio, type Sound } from "./contract.ts";

/** What the audio system needs of a game's sound bank. */
export type SoundBank = Readonly<
  Record<string, Pick<BankSound, "kind" | "loops" | "volume">>
>;

/** The sounds that each scene plays while it is on stage. */
export type SceneSounds = Readonly<
  Record<string, { readonly plays: readonly string[] }>
>;

/** What differs between the real audio system and its stand-in. */
export interface AudioParts {
  readonly bank: SoundBank;
  readonly scenes: SceneSounds;
  readonly stage: Running;
  /**
   * Starts a sound, and says when it has come to its end by itself. Undefined when there
   * is nothing to play, as when its file is missing.
   */
  readonly play: (
    id: string,
    how: Pick<BankSound, "loops" | "volume">,
    ended: () => void,
  ) => Voice | undefined;
}

/** One sound that plays. */
export interface Voice {
  /** Fades it out in this many milliseconds. */
  stop(ms: number): void;
}

export interface AudioRun extends RunningSystem<Audio> {
  /** Whether the page may make a sound now. It may not at first. */
  readonly allow: (may: boolean) => void;
  /** The ids of all that can be heard now, in the order in which it was asked for. */
  readonly playing: () => readonly string[];
  /** Ends every sound, for good. */
  readonly stop: () => void;
}

/** Long enough that no click is heard. */
const atOnce = 30;
const slowly = 400;

/** Who started a sound: the holder of a `Sound`, the triggers, or the scenes. */
type Starter = object | "triggers" | "scenes";

interface Going {
  readonly id: string;
  readonly by: Starter;
  /** Resolves when it is over, however it ended. */
  readonly ended: Promise<void>;
  isHeard(): boolean;
  start(): void;
  stop(ms: number): void;
}

/** Decides what plays. Whoever calls it says when the page may make a sound. */
export function runAudio({ bank, scenes, stage, play }: AudioParts): AudioRun {
  let allowed = false;
  let stopped = false;
  /** Everything that plays, or will as soon as it may. */
  const going = new Set<Going>();

  const inBank = (id: string) => {
    const found = own(bank, id);
    if (found) return found;
    throw new Error(`The sound bank has no sound "${id}".`);
  };

  const begin = (id: string, by: Starter): Going => {
    const { loops, volume } = inBank(id);
    let voice: Voice | undefined;
    let end = () => {};
    const ended = new Promise<void>((resolve) => {
      end = () => {
        going.delete(one);
        resolve();
      };
    });
    const one: Going = {
      id,
      by,
      ended,
      isHeard: () => allowed && voice !== undefined,
      start() {
        voice ??= play(id, { loops, volume }, end);
        if (!voice) end();
      },
      stop(ms) {
        if (!going.has(one)) return;
        voice?.stop(ms);
        end();
      },
    };
    going.add(one);
    if (allowed) one.start();
    // An effect that is late would belong to nothing that is on screen by then.
    else if (stopped || (by !== "scenes" && !loops)) end();
    return one;
  };

  const startedBy = (by: Starter, id: string) =>
    [...going].filter((one) => one.by === by && one.id === id);
  const playFor = (by: Starter, id: string) => {
    const [already] = startedBy(by, id);
    return already && inBank(id).loops ? already : begin(id, by);
  };

  // With those that have ended, so that a change on the stage does not start them again.
  let ofScenes = new Map<string, Going>();
  const followStage = () => {
    const onStage = stage.read("scenes") as readonly string[];
    const wanted = onStage.flatMap((scene) => own(scenes, scene)?.plays ?? []);
    const before = ofScenes;
    ofScenes = new Map();
    for (const id of new Set(wanted)) {
      ofScenes.set(id, before.get(id) ?? begin(id, "scenes"));
    }
    for (const [id, one] of before) {
      if (ofScenes.has(id)) continue;
      one.stop(inBank(id).kind === "effect" ? atOnce : slowly);
    }
  };
  followStage();
  const leaveStage = stage.listen(followStage);

  const playing = () =>
    [...going].filter((one) => one.isHeard()).map(({ id }) => id);

  function sound(reference: Parameters<Audio["sound"]>[0]): Sound;
  function sound(
    reference: Parameters<Audio["sound"]>[0] | undefined,
  ): Sound | undefined;
  function sound(reference: Parameters<Audio["sound"]>[0] | undefined) {
    if (!reference) return undefined;
    if (!("sound" in reference)) {
      throw new Error(`"${reference.element}" is an element, not a sound.`);
    }
    const id = reference.sound;
    inBank(id);
    const holder: Sound = {
      play: () => void playFor(holder, id),
      stop() {
        for (const one of startedBy(holder, id)) one.stop(atOnce);
      },
    };
    return holder;
  }

  return {
    contract: audio,
    system: { sound },
    running: createRunning(audio.descriptor, () => ({
      triggers: {
        async play({ sound }) {
          await playFor("triggers", sound as string).ended;
          return { sound: sound as string };
        },
        stop({ sound }) {
          const { kind } = inBank(sound as string);
          for (const one of startedBy("triggers", sound as string)) {
            one.stop(kind === "effect" ? atOnce : slowly);
          }
          return { sound: sound as string };
        },
      },
      reads: {
        isPlaying: ({ sound }) => playing().includes(sound as string),
      },
      snap() {
        for (const one of going) if (one.by === "triggers") one.stop(atOnce);
      },
    })),
    playing,
    allow(may) {
      allowed = may && !stopped;
      if (allowed) for (const one of going) one.start();
    },
    stop() {
      stopped = true;
      allowed = false;
      leaveStage();
      for (const one of going) one.stop(0);
    },
  };
}
