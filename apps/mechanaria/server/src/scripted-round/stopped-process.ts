// Plays a scripted round, and dies as soon as the journal holds a number of records:
//
//   node stopped-process.ts <journal> <script> <records>
//
// It dies as in a crash: nothing is closed, and the module that added the last record
// never hears that it was kept.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { play, startBackend } from "./play.ts";
import { scripts, type ScriptName } from "./scripts.ts";

/** Resolves once the process is dead. */
export async function playUntilStopped(
  path: string,
  script: ScriptName,
  records: number,
): Promise<void> {
  const child = spawn(
    process.execPath,
    [import.meta.filename, path, script, String(records)],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let said = "";
  child.stderr.on("data", (text) => (said += String(text)));
  const [code] = (await once(child, "close")) as [number | null];
  if (code === 0 || said !== "") {
    throw new Error(`The process was not stopped. ${said}`);
  }
}

if (import.meta.main) {
  const [path = "", script = "", records] = process.argv.slice(2);
  const backend = await startBackend(path);
  const { system } = backend.journal;
  const append = system.append.bind(system);
  system.append = async (record) => {
    await append(record);
    if (system.records().length < Number(records)) return;
    process.kill(process.pid, "SIGKILL");
    await new Promise(() => {});
  };
  await play(backend, scripts[script as ScriptName]);
}
