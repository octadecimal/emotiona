import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import {
  assets,
  type AssetManifest,
  type Assets,
} from "mechanaria-engine-core/systems/frontend/assets";

export interface LoadedAssets extends RunningSystem<Assets> {
  /**
   * Loads every file of the manifest. Rejects when an image is missing. The game goes on
   * without a sound, and `failed` says which one.
   */
  readonly load: () => Promise<void>;
}

/** Loads the files of a manifest. `base` is the address of the folder it is in. */
export function createAssets(
  manifest: AssetManifest,
  base: string,
): LoadedAssets {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const filesOf = (records: AssetManifest["images"]) =>
    Object.values(records).flatMap(({ levels }) =>
      levels.map(({ file }) => file),
    );
  const needed = new Set(filesOf(manifest.images));
  const wanted = new Set([...needed, ...filesOf(manifest.sounds)]);
  let done = 0;
  let announce: (event: string, data?: { file: string }) => void;

  const find = (records: AssetManifest["images"], id: string) => {
    const file = Object.hasOwn(records, id)
      ? records[id]?.levels[0]?.file
      : undefined;
    const bytes = file === undefined ? undefined : files.get(file);
    if (!bytes) throw new Error(`"${id}" is not loaded.`);
    return bytes;
  };
  const loadFile = async (file: string) => {
    try {
      const response = await fetch(new URL(file, base));
      if (!response.ok) throw new Error(`The server says ${response.status}.`);
      files.set(file, new Uint8Array(await response.arrayBuffer()));
    } catch (cause) {
      announce("failed", { file });
      if (needed.has(file)) {
        throw new Error(`Could not load ${file}.`, { cause });
      }
    }
    done += 1;
  };

  return {
    contract: assets,
    system: {
      image: (id) => find(manifest.images, id),
      sound: (id) => find(manifest.sounds, id),
    },
    running: createRunning(assets.descriptor, (tell) => {
      announce = tell;
      return {
        triggers: {},
        reads: {
          progress: () => (wanted.size === 0 ? 1 : done / wanted.size),
        },
      };
    }),
    async load() {
      await Promise.all([...wanted].map(loadFile));
      announce("loaded");
    },
  };
}
