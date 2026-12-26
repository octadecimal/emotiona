import {
  storedRecordSchema,
  type StoredRecord,
} from "mechanaria-engine-core/systems/backend/storage";

/** The start of a record that a stop cut short, so nobody was told that it was kept. */
export interface CutShort {
  readonly line: number;
  /** The byte of the file at which it starts. */
  readonly from: number;
  readonly bytes: number;
}

const newline = 0x0a;

/** Reads every line. Only the last may be cut short. Any other fault throws. */
export function readJournal(
  path: string,
  bytes: Uint8Array,
): {
  readonly records: readonly StoredRecord[];
  readonly cutShort?: CutShort;
  /** The last record is whole, and only the end of its line is missing. */
  readonly needsNewline?: true;
} {
  const records: StoredRecord[] = [];
  const read = (line: Uint8Array) => {
    try {
      records.push(storedRecordSchema.parse(parseJson(line)));
    } catch (cause) {
      throw new Error(
        `Line ${records.length + 1} of ${path} is damaged. Nothing starts until it is put right.`,
        { cause },
      );
    }
  };

  let from = 0;
  for (;;) {
    const end = bytes.indexOf(newline, from);
    if (end === -1) break;
    read(bytes.subarray(from, end));
    from = end + 1;
  }

  const rest = bytes.subarray(from);
  if (rest.length === 0) return { records };
  try {
    parseJson(rest);
  } catch {
    // A part of a record is never JSON, because its last bracket is missing.
    const line = records.length + 1;
    return { records, cutShort: { line, from, bytes: rest.length } };
  }
  read(rest);
  return { records, needsNewline: true };
}

function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
