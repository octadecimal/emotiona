import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface Server {
  readonly url: string;
  readonly stop: () => Promise<void>;
}

/** Starts one API on a free port, serving the built files in `webDir`. */
export async function startServer(
  binary: string,
  dataDir: string,
  webDir: string,
): Promise<Server> {
  const own = Object.entries(process.env).filter(
    ([name]) => !/^(?:EMOTIONA|OPENROUTER)_/iu.test(name),
  );
  const child = spawn(binary, [], {
    env: {
      ...Object.fromEntries(own),
      EMOTIONA_ADDR: "127.0.0.1:0",
      EMOTIONA_DATA_DIR: dataDir,
      EMOTIONA_STATIC_DIR: webDir,
      EMOTIONA_CHAT_SOURCE: "recorded",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const exited = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exited;
    }
  };
  let log = "";
  try {
    const port = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("The API did not start in 60 seconds")),
        60_000,
      );
      const settle = (done: () => void) => {
        clearTimeout(timeout);
        done();
      };
      child.once("error", (error) => settle(() => reject(error)));
      child.once("exit", () =>
        settle(() => reject(new Error(`The API stopped: ${log}`))),
      );
      child.stderr.on("data", (chunk: Buffer) => {
        log = (log + chunk.toString("utf8")).slice(-4000);
        const found = /API listening on 127\.0\.0\.1:(\d+)/u.exec(log)?.[1];
        if (found) settle(() => resolve(found));
      });
    });
    const url = `http://127.0.0.1:${port}`;
    // Without a session, the API answers only with the sign-in page.
    const served = await (await fetch(`${url}/sign-in`)).text();
    if (served !== (await readFile(join(webDir, "sign-in.html"), "utf8")))
      throw new Error("The API does not serve the files that were built");
    return { url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
