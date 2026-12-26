import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import { openJournal, type Journal } from "./index.ts";

// Starting a process takes seconds on a busy machine, and these tests start several.
const limit = { timeout: 60_000 };

let folder = "";
let path = "";
const opened: Journal[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mechanaria-journal-"));
  path = join(folder, "journal.ndjson");
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const journal of opened.splice(0)) await journal.close();
  rmSync(folder, { recursive: true });
});

const start = async () => {
  const journal = await openJournal(path);
  opened.push(journal);
  return journal;
};
const restart = async () => {
  for (const journal of opened.splice(0)) await journal.close();
  return start();
};
/** What every open file does, to watch it or to step in. */
const handles = async () => {
  const handle = await open(path, "a");
  await handle.close();
  return Object.getPrototypeOf(handle) as FileHandle;
};
const turn = () => new Promise((resolve) => setImmediate(resolve));
const note = (text: string): StoredRecord => ({
  module: "notes",
  version: 1,
  text,
});
const line = (text: string) => `${JSON.stringify(note(text))}\n`;
const file = () => readFileSync(path, "utf8");

describe("the journal", () => {
  it("holds one line for each record, and gives them back after a restart", async () => {
    const { system } = await start();
    await Promise.all(
      ["a", "ü\n", "c"].map((text) => system.append(note(text))),
    );
    expect(file()).toBe(line("a") + line("ü\n") + line("c"));
    const again = await restart();
    expect(again.system.records()).toEqual(["a", "ü\n", "c"].map(note));
    expect(again.cutShort).toBeUndefined();
    await again.system.append(note("d"));
    expect(file()).toBe(line("a") + line("ü\n") + line("c") + line("d"));
  });

  it("is flushed to the disk before a record counts", async () => {
    const { system } = await start();
    const files = await handles();
    const write = vi.spyOn(files, "appendFile");
    const flush = vi.spyOn(files, "sync");
    let written = () => {};
    let flushed = () => {};
    write.mockReturnValueOnce(new Promise((resolve) => (written = resolve)));
    flush.mockReturnValueOnce(new Promise((resolve) => (flushed = resolve)));
    let told = false;
    const added = system.append(note("a")).then(() => (told = true));
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await turn();
    expect(flush).not.toHaveBeenCalled();
    written();
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1));
    await turn();
    expect(told).toBe(false);
    flushed();
    await added;
  });

  it("adds nothing more after a flush that failed", async () => {
    const { system } = await start();
    await system.append(note("a"));
    const files = await handles();
    const flush = vi.spyOn(files, "sync");
    flush.mockRejectedValueOnce(new Error("EIO"));
    await expect(system.append(note("b"))).rejects.toThrow("EIO");
    await expect(system.append(note("c"))).rejects.toThrow("next start");
    expect(system.records()).toEqual([note("a")]);
    // Nobody was told about b. It is there, so the next start counts it.
    const again = await restart();
    expect(again.system.records()).toEqual([note("a"), note("b")]);
  });

  it("does not start without its folder", async () => {
    path = join(folder, "missing", "journal.ndjson");
    await expect(start()).rejects.toThrow("missing");
  });
});

describe("a last line that a stop cut short", () => {
  it.each([
    ["in the middle", line("lost").slice(0, 20)],
    ["inside a letter", Buffer.from(line("ü")).subarray(0, 39)],
    ["with space the system had set aside", "\0".repeat(64)],
  ])("is reported and never joined: %s", async (_, rest) => {
    writeFileSync(path, line("a"));
    appendFileSync(path, rest);
    const journal = await start();
    expect(journal.cutShort).toEqual({
      line: 2,
      from: line("a").length,
      bytes: rest.length,
    });
    expect(journal.system.records()).toEqual([note("a")]);
    expect(file()).toBe(line("a"));
    await journal.system.append(note("b"));
    const again = await restart();
    expect(again.system.records()).toEqual([note("a"), note("b")]);
    expect(again.cutShort).toBeUndefined();
  });

  it("can be the first", async () => {
    writeFileSync(path, "{");
    const journal = await start();
    expect(journal.cutShort).toEqual({ line: 1, from: 0, bytes: 1 });
    expect(file()).toBe("");
  });

  it("counts when only the end of the line is missing", async () => {
    writeFileSync(path, line("a") + line("b").trimEnd());
    const journal = await start();
    expect(journal.system.records()).toEqual([note("a"), note("b")]);
    expect(journal.cutShort).toBeUndefined();
    await journal.system.append(note("c"));
    expect(file()).toBe(line("a") + line("b") + line("c"));
  });
});

describe("a path that leads elsewhere once the file is read", () => {
  /** Runs right after the start has read the file, before it cuts anything. */
  const afterReading = async (run: () => void) => {
    const files = await handles();
    const { size } = statSync(path);
    vi.spyOn(files, "readFile").mockImplementationOnce(() => {
      const bytes = readFileSync(path);
      expect(bytes).toHaveLength(size);
      run();
      return Promise.resolve(bytes);
    });
  };
  const mine = line("a") + line("lost").slice(0, 20);
  const other = line("x").repeat(9);

  it("cuts nothing when another file has taken its place", async () => {
    writeFileSync(path, mine);
    const moved = join(folder, "moved.ndjson");
    await afterReading(() => {
      renameSync(path, moved);
      writeFileSync(path, other);
    });
    await expect(start()).rejects.toThrow("replaced");
    expect(file()).toBe(other);
    expect(readFileSync(moved, "utf8")).toBe(mine);
  });

  it("cuts the file it read when the working directory changes", async () => {
    writeFileSync(path, mine);
    const elsewhere = join(folder, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "journal.ndjson"), other);
    const before = process.cwd();
    try {
      process.chdir(folder);
      await afterReading(() => process.chdir(elsewhere));
      const journal = await openJournal("journal.ndjson");
      opened.push(journal);
      expect(journal.cutShort?.line).toBe(2);
    } finally {
      process.chdir(before);
    }
    expect(file()).toBe(line("a"));
    expect(readFileSync(join(elsewhere, "journal.ndjson"), "utf8")).toBe(other);
  });
});

describe("a damaged line", () => {
  it.each([
    ["that is not JSON", `${line("b").slice(0, 20)}\n`],
    ["that is empty", "\n"],
    ["that is no record", '{"text":"b"}\n'],
    ["that is not text", Buffer.from([0x22, 0xff, 0x22, 0x0a])],
  ])("stops the start and changes nothing: %s", async (_, damaged) => {
    writeFileSync(path, line("a"));
    appendFileSync(path, damaged);
    appendFileSync(path, line("c") + "{");
    const before = readFileSync(path);
    await expect(start()).rejects.toThrow("Line 2 of");
    expect(readFileSync(path).equals(before)).toBe(true);
    // The refused start holds nothing back.
    writeFileSync(path, line("a"));
    await start();
  });

  it("is damaged at the end too, when it is whole", async () => {
    writeFileSync(path, `${line("a")}{"text":"b"}`);
    await expect(start()).rejects.toThrow("Line 2 of");
  });
});

describe("a journal that is open already", limit, () => {
  const other = (code: string) => {
    const module = JSON.stringify(new URL("index.ts", import.meta.url).href);
    return spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { openJournal } from ${module}; ${code}`,
        path,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
  };

  it("is refused to a second process, and free once the first is killed", async () => {
    const first = other(
      "await openJournal(process.argv[1]); console.log('open'); setInterval(() => {}, 1000);",
    );
    await once(first.stdout, "data");
    await expect(start()).rejects.toThrow("Another process");
    first.kill("SIGKILL");
    await once(first, "close");
    await start();

    const second = other("await openJournal(process.argv[1]);");
    let said = "";
    second.stderr.on("data", (text) => (said += String(text)));
    const [code] = (await once(second, "close")) as [number];
    expect([code, said.includes("Another process")]).toEqual([1, true]);
  });

  it("is refused under another name too", async () => {
    await start();
    const link = join(folder, "link.ndjson");
    linkSync(path, link);
    await expect(openJournal(link)).rejects.toThrow("Another process");
  });
});
