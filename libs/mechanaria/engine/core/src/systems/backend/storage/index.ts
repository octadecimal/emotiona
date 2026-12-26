import { z } from "zod";
import {
  createRunning,
  jsonSchema,
  systemDescriptorSchema,
  type Data,
  type Json,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";

/** One thing that happened. `module` wrote it, and `version` is the shape it has. */
export interface StoredRecord {
  readonly module: string;
  readonly version: number;
  readonly [part: string]: Json;
}

/** What every record has. The module that wrote it knows the rest. */
export const storedRecordSchema = z
  .object({ module: z.string().min(1), version: z.int().positive() })
  .catchall(jsonSchema);

/**
 * How a record names a session: the SHA-256 of its id. The id itself opens the
 * session's balance to whoever has it, so it is never in a record.
 */
export const recordedSessionSchema = z
  .string()
  .regex(
    /^sha256:[0-9a-f]{64}$/,
    "A record names a session by its fingerprint, `sha256:` and 64 digits.",
  );

/** Records that are only ever added. They are the truth, and all else follows from them. */
export interface Storage {
  /**
   * Adds a record. Resolves once a stop can no longer lose it. When it rejects, the
   * record may or may not be there, so nothing more is added until the next start
   * reads what is.
   */
  append(record: StoredRecord): Promise<void>;
  /** Every record, oldest first. */
  records(): readonly StoredRecord[];
}

export const storage: SystemContract<Storage> = {
  descriptor: systemDescriptorSchema.parse({
    name: "storage",
    about:
      "Keeps records. A record is never changed, and only the module it belongs to adds it.",
    events: {
      failed: {
        about:
          "A record could not be written. Nothing more is added until the next start.",
        with: { reason: { type: "text" } },
      },
    },
    reads: { records: { about: "Every record, oldest first.", gives: "data" } },
  }),
};

/**
 * One module's own records, each with its line. Throws when one is not as the schema
 * says, so that nothing starts from records it only half knows.
 */
export function recordsOf<Schema extends z.ZodType>(
  { records }: Pick<Storage, "records">,
  module: string,
  schema: Schema,
): { readonly line: number; readonly record: z.output<Schema> }[] {
  return records().flatMap((stored, index) => {
    if (stored.module !== module) return [];
    const line = index + 1;
    const parsed = schema.safeParse(stored);
    if (parsed.success) return [{ line, record: parsed.data }];
    throw new Error(
      `Record ${line}, from ${module}, cannot be read. ${z.prettifyError(parsed.error)}`,
    );
  });
}

/**
 * What a module makes of its records, made once for each storage. Every module over one
 * storage gets the same, however many graphs there are, so no two decide apart. When it
 * cannot be made, the next call tries again.
 */
export function onePerStorage<State extends object>(
  make: (storage: Storage) => State,
): (storage: Storage) => State {
  const made = new WeakMap<Storage, State>();
  return (storage) => {
    const state = made.get(storage) ?? make(storage);
    made.set(storage, state);
    return state;
  };
}

/** Runs tasks one after the other. One that fails does not hold up the next. */
export function createQueue(): <Value>(
  task: () => Promise<Value>,
) => Promise<Value> {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const turn = last.then(task);
    last = turn.catch(() => {});
    return turn;
  };
}

/**
 * Storage over anything that can keep a line of text. `found` is what it holds
 * already. `write` resolves once a stop can no longer lose the line.
 */
export function runStorage(
  found: readonly StoredRecord[],
  write: (line: string) => Promise<void>,
): RunningSystem<Storage> {
  const records = [...found];
  const inTurn = createQueue();
  let failure: Error | undefined;
  let announce: (event: string, data: Data) => void;

  const system: Storage = {
    // Async, so that a record that is refused rejects like one that is not written.
    append: async (record) => {
      const line = JSON.stringify(record);
      // Held as the next start would read it.
      const kept: StoredRecord = storedRecordSchema.parse(JSON.parse(line));
      return inTurn(async () => {
        if (failure) throw failure;
        try {
          await write(line);
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : String(cause);
          failure = new Error(
            `Nothing can be recorded until the next start. ${reason}`,
            { cause },
          );
          announce("failed", { reason });
          throw failure;
        }
        records.push(kept);
      });
    },
    records: () => records,
  };
  return {
    contract: storage,
    system,
    running: createRunning(storage.descriptor, (tell) => {
      announce = tell;
      return { triggers: {}, reads: { records: () => records } };
    }),
  };
}
