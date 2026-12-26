import {
  link,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { basename, join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  ask,
  askRaw,
  canLinkFiles,
  makeRepository,
  sampleText,
  startServer,
  temporaryFolder,
  type Request,
} from "./studio.test-support.ts";

interface Opened {
  readonly document: Record<string, unknown>;
  readonly version: string;
}

async function edited() {
  const place = await makeRepository(await sampleText());
  const running = await startServer({
    repository: place.repository,
    file: place.file,
  });
  const opened = JSON.parse((await ask(running.port)).body) as Opened;
  const changed: Opened["document"] = {
    ...opened.document,
    title: "Changed",
  };
  const body = JSON.stringify({ document: changed, version: opened.version });
  return { ...place, ...running, ...opened, changed, body };
}

it("gives the document and saves it", async () => {
  const { port, file, body } = await edited();
  const saved = await ask(port, { method: "PUT", body });
  expect(saved.status).toBe(200);
  expect(await readFile(file, "utf8")).toBe(
    (await sampleText()).replace('"Pocket Lines"', '"Changed"'),
  );
  const again = JSON.parse((await ask(port)).body) as Opened;
  expect(JSON.parse(saved.body)).toEqual({
    saved: true,
    version: again.version,
  });
});

it("knows its page as localhost too", async () => {
  const { port, body } = await edited();
  const host = `localhost:${port}`;
  const headers = { host, origin: `http://${host}` };
  expect((await ask(port, { headers: { host } })).status).toBe(200);
  expect((await ask(port, { method: "PUT", headers, body })).status).toBe(200);
});

// Each changes one thing about a save that would work.
const refused: readonly [
  string,
  number,
  (own: Awaited<ReturnType<typeof edited>>) => Request,
][] = [
  [
    "another page's origin",
    403,
    () => ({ headers: { origin: "http://a.test" } }),
  ],
  [
    "a page on another local port",
    403,
    ({ port }) => ({ headers: { origin: `http://127.0.0.1:${port + 1}` } }),
  ],
  [
    "the secure form of its origin",
    403,
    ({ port }) => ({ headers: { origin: `https://127.0.0.1:${port}` } }),
  ],
  ["a page without an origin", 403, () => ({ headers: { origin: "null" } })],
  ["no origin", 403, () => ({ headers: { origin: undefined } })],
  [
    "a page that reached it under another name",
    403,
    ({ port }) => ({
      headers: { host: `a.test:${port}`, origin: `http://a.test:${port}` },
    }),
  ],
  // Vite itself lets these two names through.
  [
    "another local name",
    403,
    ({ port }) => ({
      headers: {
        host: `a.localhost:${port}`,
        origin: `http://a.localhost:${port}`,
      },
    }),
  ],
  [
    "another address",
    403,
    ({ port }) => ({
      headers: { host: `10.0.0.1:${port}`, origin: `http://10.0.0.1:${port}` },
    }),
  ],
  [
    "a body declared as text",
    415,
    () => ({ headers: { "content-type": "text/plain" } }),
  ],
  [
    "a body declared as a form that mentions JSON",
    415,
    () => ({
      headers: { "content-type": "text/plain; a=application/json" },
    }),
  ],
  [
    "a body that is not declared",
    415,
    () => ({ headers: { "content-type": undefined } }),
  ],
  ["a body that is no JSON", 400, () => ({ body: "{" })],
  [
    "a document that is no game",
    422,
    ({ version }) => ({
      body: JSON.stringify({ document: { title: "No game" }, version }),
    }),
  ],
  [
    "a document with another backend group",
    422,
    ({ changed, version }) => ({
      body: JSON.stringify({
        document: { ...changed, backend: { children: {} } },
        version,
      }),
    }),
  ],
  [
    "a document whose backend group only spells out a default",
    422,
    ({ changed, version }) => ({
      body: JSON.stringify({
        document: {
          ...changed,
          backend: { ...(changed["backend"] as object), orchestrations: {} },
        },
        version,
      }),
    }),
  ],
  // The order of names counts, so that a save never moves the backend's lines.
  [
    "a document with its backend group in another order",
    422,
    ({ changed, version }) => ({
      body: JSON.stringify({
        document: {
          ...changed,
          backend: {
            children: {
              operator: {
                version: "0.1.0",
                library: "mechanaria-play-money-operator-backend",
                settings: { startBalance: "100000" },
              },
            },
          },
        },
        version,
      }),
    }),
  ],
  [
    "an old hash",
    409,
    ({ changed }) => ({
      body: JSON.stringify({ document: changed, version: "0".repeat(64) }),
    }),
  ],
  [
    "no hash",
    400,
    ({ changed }) => ({ body: JSON.stringify({ document: changed }) }),
  ],
  [
    "a path in the body",
    400,
    ({ changed, version }) => ({
      body: JSON.stringify({
        document: changed,
        version,
        path: "games/other.json",
      }),
    }),
  ],
  ["a path in the address", 404, () => ({ path: "/game-file/other.json" })],
  [
    "a path that climbs",
    404,
    () => ({ path: "/game-file/..%2f..%2fother.json" }),
  ],
  ["a path in the query", 404, () => ({ path: "/game-file?path=other.json" })],
  ["another method", 405, () => ({ method: "POST" })],
];

it.each(refused)("refuses %s", async (_name, status, change) => {
  const own = await edited();
  const before = await readFile(own.file);
  const answer = await ask(own.port, {
    method: "PUT",
    body: own.body,
    ...change(own),
  });
  expect(answer.status).toBe(status);
  expect(await readFile(own.file)).toEqual(before);
  expect(await readdir(join(own.repository, "games"))).toEqual(["game.json"]);
});

it("shows the document to no page under another name", async () => {
  const { port } = await edited();
  for (const host of [`a.test:${port}`, `a.localhost:${port}`, "127.0.0.1"]) {
    const answer = await ask(port, { headers: { host } });
    expect(answer.status).toBe(403);
    expect(answer.body).not.toContain("Pocket Lines");
  }
});

it("writes one of two saves sent at once, and refuses the other", async () => {
  const { port, file, document, version } = await edited();
  const answers = await Promise.all(
    ["One", "Two"].map(async (title) => ({
      title,
      ...(await ask(port, {
        method: "PUT",
        body: JSON.stringify({ document: { ...document, title }, version }),
      })),
    })),
  );
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winner = answers.find(({ status }) => status === 200);
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
    title: winner?.title,
  });
});

it("listens on 127.0.0.1 only", async () => {
  const { address, port } = await edited();
  expect(address).toMatchObject({ address: "127.0.0.1", family: "IPv4" });
  const others = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(
      ({ family, address }) => family === "IPv4" && address !== "127.0.0.1",
    )
    .map(({ address }) => address);
  await Promise.all(
    ["::1", ...others].map((host) =>
      expect(
        new Promise((resolve, reject) => {
          const sent = request({ host, port, timeout: 3000 }, resolve);
          sent.on("timeout", () => sent.destroy(new Error("No answer.")));
          sent.on("error", reject);
          sent.end();
        }),
      ).rejects.toThrow(),
    ),
  );
});

it.each([true, "0.0.0.0", "::", "localhost"])(
  "does not start on the host %s",
  async (host) => {
    const { repository, file } = await makeRepository();
    await expect(startServer({ repository, file }, host)).rejects.toThrow(
      "127.0.0.1",
    );
  },
);

it("does not start for a file that it may not open", async () => {
  const { repository } = await makeRepository();
  const { file } = await makeRepository();
  await expect(startServer({ repository, file })).rejects.toThrow(
    "outside the repository",
  );
  const broken = join(repository, "broken.json");
  await writeFile(broken, "{}\n");
  await expect(startServer({ repository, file: broken })).rejects.toThrow(
    "is not a game",
  );
});

it("reads for no other page, and allows none to", async () => {
  const { port } = await edited();
  const own = `http://127.0.0.1:${port}`;
  for (const origin of [
    "http://127.0.0.1:9999",
    "http://localhost:3000",
    "http://evil.localhost:8080",
    "https://a.test",
    "null",
  ]) {
    for (const method of ["GET", "OPTIONS", "HEAD"]) {
      const answer = await ask(port, { method, headers: { origin } });
      expect(answer.status).toBe(403);
      expect(answer.headers).not.toHaveProperty("access-control-allow-origin");
      expect(answer.body).not.toContain("Pocket Lines");
    }
    const page = await ask(port, {
      path: "/@vite/client",
      headers: { origin },
    });
    expect(page.headers).not.toHaveProperty("access-control-allow-origin");
  }
  expect((await ask(port, { headers: { origin: own } })).status).toBe(200);
  expect((await ask(port)).status).toBe(200);
});

it("refuses a request with two hosts", async () => {
  const { port } = await edited();
  const own = `127.0.0.1:${port}`;
  for (const hosts of [
    [own, "a.test"],
    [own, own],
  ]) {
    const lines = hosts.map((host) => `Host: ${host}\r\n`).join("");
    const answer = await askRaw(
      port,
      `GET /game-file HTTP/1.1\r\n${lines}Connection: close\r\n\r\n`,
    );
    expect(answer).toMatch(/^HTTP\/1.1 403 /);
    expect(answer).not.toContain("Pocket Lines");
  }
});

/** The start of a save from the studio's own page. */
const head = (port: number, length: string) =>
  `PUT /game-file HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Type: application/json\r\n${length}\r\n\r\n`;

it("refuses a document that says it is too large, before it arrives", async () => {
  const { port, file } = await edited();
  const before = await readFile(file);
  const answer = await askRaw(port, head(port, "Content-Length: 5000001"), "{");
  expect(answer).toMatch(/^HTTP\/1.1 413 /);
  expect(await readFile(file)).toEqual(before);
});

it("stops reading a document of unknown size at the limit", async () => {
  const { port, file } = await edited();
  const before = await readFile(file);
  // The body has no end, so only the limit can bring an answer.
  const chunk = `${(100_000).toString(16)}\r\n${"x".repeat(100_000)}\r\n`;
  const answer = await askRaw(
    port,
    head(port, "Transfer-Encoding: chunked"),
    ...Array.from({ length: 51 }, () => chunk),
  );
  expect(answer).toMatch(/^HTTP\/1.1 413 /);
  expect(await readFile(file)).toEqual(before);
});

it("does not wait for ever for a document that stops arriving", async () => {
  const { port } = await edited();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const answer = askRaw(port, head(port, "Content-Length: 100"), "{");
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await answer).toMatch(/^HTTP\/1.1 408 /);
});

it("tells the page no path of this machine", async () => {
  const { port, repository, file, body } = await edited();
  await rm(file);
  await mkdir(file);
  for (const request of [{}, { method: "PUT", body }]) {
    const answer = await ask(port, request);
    expect(answer.status).toBe(500);
    expect(answer.body).toContain("terminal");
    expect(answer.body).not.toContain("game.json");
    expect(answer.body).not.toContain(basename(repository));
  }
});

/** Saves another title through a server that opens a copy. */
async function saveInCopy(
  place: { repository: string; file: string; copies: string },
  title: string,
) {
  const { server, port } = await startServer(place);
  const { document, version } = JSON.parse((await ask(port)).body) as Opened;
  const saved = await ask(port, {
    method: "PUT",
    body: JSON.stringify({ document: { ...document, title }, version }),
  });
  await server.close();
  return { opened: document["title"], status: saved.status };
}

it("changes only the copy, and makes it again at the next start", async () => {
  const place = await makeRepository();
  const before = await readFile(place.file);
  const copy = join(place.copies, "0", "game.json");

  expect(await saveInCopy(place, "First")).toEqual({
    opened: "Pocket Lines",
    status: 200,
  });
  expect(await readFile(copy, "utf8")).toContain('"First"');
  expect(await saveInCopy(place, "Second")).toEqual({
    opened: "Pocket Lines",
    status: 200,
  });
  expect(await readFile(place.file)).toEqual(before);
});

it.runIf(canLinkFiles)(
  "does not reach the original when it is opened through a link",
  async () => {
    const place = await makeRepository();
    const original = await readFile(place.file);
    const linked = join(place.repository, "linked.json");
    await symlink(place.file, linked, "file");
    await saveInCopy({ ...place, file: linked }, "Changed");
    expect(await readFile(place.file)).toEqual(original);
  },
);

it("does not reach the original through a link left where the copy goes", async () => {
  const place = await makeRepository();
  const original = await readFile(place.file);

  const folder = join(place.repository, "links", "0");
  await mkdir(folder, { recursive: true });
  await link(place.file, join(folder, "game.json"));
  await saveInCopy(
    { ...place, copies: join(place.repository, "links") },
    "Changed",
  );
  expect(await readFile(place.file)).toEqual(original);

  const folders = join(place.repository, "folders");
  await mkdir(folders);
  await symlink(
    join(place.repository, "games"),
    join(folders, "0"),
    "junction",
  );
  await saveInCopy({ ...place, copies: folders }, "Changed");
  expect(await readFile(place.file)).toEqual(original);
});

it("makes no copy through a folder that is a link", async () => {
  const place = await makeRepository();
  const outside = await temporaryFolder();
  await mkdir(join(outside, "0"));
  await writeFile(join(outside, "0", "keep.txt"), "Keep this.");
  await symlink(outside, place.copies, "junction");
  await expect(startServer(place)).rejects.toThrow("through a link");
  expect(await readdir(join(outside, "0"))).toEqual(["keep.txt"]);
});

it("touches nothing outside when a folder above the copies is a link", async () => {
  const place = await makeRepository();
  const outside = await temporaryFolder();
  await mkdir(join(outside, "copies", "0"), { recursive: true });
  await writeFile(join(outside, "copies", "0", "keep.txt"), "Keep this.");
  await symlink(outside, join(place.repository, "nested"), "junction");
  for (const copies of ["nested/copies", "nested/new/copies"]) {
    await expect(
      startServer({ ...place, copies: join(place.repository, copies) }),
    ).rejects.toThrow("through a link");
  }
  expect(await readdir(outside)).toEqual(["copies"]);
  expect(await readdir(join(outside, "copies", "0"))).toEqual(["keep.txt"]);
});

it("makes no copy outside the repository", async () => {
  const place = await makeRepository();
  const copies = join(await temporaryFolder(), "copies");
  await expect(startServer({ ...place, copies })).rejects.toThrow("outside");
  await expect(readdir(copies)).rejects.toThrow("ENOENT");
});

it("knows its own copy in a repository that is opened through a link", async () => {
  const place = await makeRepository();
  await saveInCopy(place, "First");
  const linked = join(await temporaryFolder(), "linked");
  await symlink(place.repository, linked, "junction");
  const file = join(linked, "copies", "0", "game.json");
  await expect(
    startServer({ repository: linked, file, copies: join(linked, "copies") }),
  ).rejects.toThrow("own copy");
  expect(await readFile(file, "utf8")).toContain('"First"');

  const other = await saveInCopy(
    {
      repository: linked,
      file: join(linked, "games", "game.json"),
      copies: join(linked, "copies"),
    },
    "Second",
  );
  expect(other.status).toBe(200);
});

it("lets one of two starts at once have the port", async () => {
  const place = await makeRepository();
  const probe = await startServer({ ...place, copies: undefined });
  await probe.server.close();
  const starts = await Promise.allSettled(
    [1, 2].map(() => startServer(place, "127.0.0.1", probe.port)),
  );
  const failed = starts.filter((start) => start.status === "rejected");
  expect(failed).toHaveLength(1);
  expect(String(failed[0]?.reason)).toContain("already in use");
  expect((await ask(probe.port)).status).toBe(200);
});

it("leaves the copy of a studio that is running on the same port", async () => {
  const place = await makeRepository();
  const { port } = await startServer({ ...place, copies: undefined });
  const copy = join(place.copies, String(port), "game.json");
  await mkdir(join(place.copies, String(port)), { recursive: true });
  await writeFile(copy, "What the running studio has saved.");
  await expect(startServer(place, "127.0.0.1", port)).rejects.toThrow(
    "already in use",
  );
  expect(await readFile(copy, "utf8")).toBe(
    "What the running studio has saved.",
  );
});

it("does not copy one of its own copies, which the start would delete", async () => {
  const place = await makeRepository();
  await saveInCopy(place, "First");
  const file = join(place.copies, "0", "game.json");
  await expect(startServer({ ...place, file })).rejects.toThrow("own copy");
  expect(await readFile(file, "utf8")).toContain('"First"');
});
