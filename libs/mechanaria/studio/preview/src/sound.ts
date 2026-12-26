import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import {
  createAudio,
  decodeSound,
} from "mechanaria-engine-frontend/systems/audio";
import type { PageStage } from "mechanaria-engine-frontend/systems/stage";
import type { Game } from "mechanaria-studio-editing/core";
import type { SoundFiles } from "mechanaria-studio-editing/sounds";

/** One set of decoded files and two outputs, owned by the preview page. */
export function previewSound(page: Document, load: () => Promise<Assets>) {
  const sounds = new Map<string, AudioBuffer>();
  const decoding = new Map<string, Promise<void>>();
  const report = (failure: unknown) => console.error(failure);
  let stopped = false;
  let output:
    { context: AudioContext; round: GainNode; bank: GainNode } | undefined;

  const unlock = () => {
    if (stopped || !page.defaultView?.navigator.userActivation.isActive) return;
    try {
      if (!output) {
        const context = new AudioContext();
        const round = new GainNode(context, { gain: 0 });
        const bank = new GainNode(context);
        output = { context, round, bank };
        round.connect(context.destination);
        bank.connect(context.destination);
      }
      if (output.context.state === "suspended")
        void output.context.resume().catch(report);
    } catch (failure) {
      report(failure);
    }
  };

  const decode = (id: string, files: Assets) => {
    if (stopped) return Promise.resolve();
    let pending = decoding.get(id);
    if (!pending) {
      pending = decodeSound(id, files, report).then((sound) => {
        if (sound && !stopped) sounds.set(id, sound);
      });
      decoding.set(id, pending);
    }
    return pending;
  };

  let state: ReturnType<SoundFiles["read"]> = {};
  const listeners = new Set<() => void>();
  const playing = (id?: string) => {
    if (id === state.playing) return;
    state = id === undefined ? {} : { playing: id };
    for (const listener of listeners) listener();
  };
  let request = 0;
  let end: (() => void) | undefined;
  const stopBank = () => {
    request += 1;
    end?.();
    end = undefined;
    playing();
  };
  const playBank = async (id: string) => {
    unlock();
    stopBank();
    if (!output) return;
    const wanted = request;
    const { context, bank } = output;
    try {
      await decode(id, await load());
      const buffer = sounds.get(id);
      if (!buffer || wanted !== request) return;
      const source = new AudioBufferSourceNode(context, { buffer });
      const finish = () => {
        source.removeEventListener("ended", finish);
        source.disconnect();
        end = undefined;
        playing();
      };
      source.addEventListener("ended", finish);
      source.connect(bank);
      end = () => {
        source.stop();
        finish();
      };
      source.start();
      playing(id);
    } catch (failure) {
      report(failure);
    }
  };
  const bank: SoundFiles = {
    read: () => state,
    subscribe(listener) {
      if (stopped) return () => {};
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    seconds: (id) => sounds.get(id)?.duration,
    play: (id) => void playBank(id),
    stop: stopBank,
  };

  return {
    bank,
    unlock,
    build: async (game: Game, stage: PageStage, assets: Assets) => {
      const { sounds: gameSounds, scenes } = game;
      await Promise.all(
        Object.keys(gameSounds).map((id) => decode(id, assets)),
      );
      let audible = false;
      let refresh: (() => void) | undefined;
      const audio = await createAudio({
        page,
        assets,
        bank: gameSounds,
        scenes,
        report,
        stage: {
          followScenes(listener) {
            let onStage: readonly string[] = [];
            refresh = () => listener(audible ? onStage : []);
            return stage.followScenes((ids) => {
              onStage = ids;
              refresh?.();
            });
          },
        },
        output: { sounds, node: () => (audible ? output?.round : undefined) },
      });
      return {
        ...audio,
        audible(next: boolean) {
          if (audible === next) return;
          audible = next;
          if (output) output.round.gain.value = next ? 1 : 0;
          if (!next) audio.cut();
          // Scene music starts afresh on Play. Neither it nor effects wait through a jump.
          refresh?.();
        },
      };
    },
    stop() {
      if (stopped) return;
      stopped = true;
      stopBank();
      listeners.clear();
      sounds.clear();
      decoding.clear();
      if (!output) return;
      output.round.disconnect();
      output.bank.disconnect();
      void output.context.close().catch(report);
      output = undefined;
    },
  };
}
