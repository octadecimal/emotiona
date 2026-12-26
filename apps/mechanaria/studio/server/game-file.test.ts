import {
  mkdir,
  readdir,
  readFile,
  rename,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openGameFile } from "./game-file.ts";
import {
  canLinkFiles,
  makeRepository,
  sampleText,
  temporaryFolder,
} from "./studio.test-support.ts";

const endings = [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
] as const;

/** The sample with another stagger, which is on a line of its own. */
const withStagger = (text: string, stagger: number) =>
  text.replace('"stagger": 140', `"stagger": ${stagger}`);

const parse = (text: string): unknown => JSON.parse(text);

it.each(endings)(
  "writes nothing for an unchanged document, with %s line endings",
  async (_name, ending) => {
    const { repository, file } = await makeRepository(await sampleText(ending));
    const before = await readFile(file);
    const game = await openGameFile(repository, file);
    const { document, version } = await game.read();

    expect(await game.save(document, version)).toEqual({
      saved: true,
      version,
    });
    expect(await readFile(file)).toEqual(before);
  },
);

it("leaves an unchanged document alone, however the file is spaced", async () => {
  const squeezed = JSON.stringify(parse(await sampleText()));
  const { repository, file } = await makeRepository(squeezed);
  const game = await openGameFile(repository, file);
  const { document, version } = await game.read();

  await game.save(document, version);
  expect(await readFile(file, "utf8")).toBe(squeezed);
});

it.each(endings)(
  "changes only the line of a changed setting, and back, with %s line endings",
  async (_name, ending) => {
    const text = await sampleText(ending);
    const { repository, file } = await makeRepository(text);
    const game = await openGameFile(repository, file);
    const { version } = await game.read();

    const saved = await game.save(parse(withStagger(text, 200)), version);
    expect(await readFile(file, "utf8")).toBe(withStagger(text, 200));
    if (!saved.saved) throw new Error(saved.message);
    expect(saved.version).toBe((await game.read()).version);

    await game.save(parse(text), saved.version);
    expect(await readFile(file, "utf8")).toBe(text);
  },
);

it("leaves no other file behind", async () => {
  const { repository, file } = await makeRepository();
  const game = await openGameFile(repository, file);
  const { version } = await game.read();
  await game.save(parse(withStagger(await sampleText(), 200)), version);
  expect(await readdir(join(repository, "games"))).toEqual(["game.json"]);
});

it("writes one of two saves that arrive together, and refuses the other", async () => {
  const text = await sampleText();
  const { repository, file } = await makeRepository(text);
  const game = await openGameFile(repository, file);
  const { version } = await game.read();

  const [first, second] = await Promise.all([
    game.save(parse(withStagger(text, 200)), version),
    game.save(parse(withStagger(text, 300)), version),
  ]);

  expect(first.saved).toBe(true);
  expect(second).toMatchObject({ saved: false, why: "changed-on-disk" });
  expect(await readFile(file, "utf8")).toBe(withStagger(text, 200));
});

it("saves again after a save that failed", async () => {
  const text = await sampleText();
  const { repository, file } = await makeRepository(text);
  const game = await openGameFile(repository, file);
  const { version } = await game.read();

  expect(await game.save({ title: "No game" }, version)).toMatchObject({
    saved: false,
    why: "refused",
  });
  expect(await game.save(parse(withStagger(text, 200)), version)).toMatchObject(
    { saved: true },
  );
});

it("does not bring back a file that was deleted", async () => {
  const text = await sampleText();
  const { repository, file } = await makeRepository(text);
  const game = await openGameFile(repository, file);
  const { version } = await game.read();
  await unlink(file);

  expect(await game.save(parse(withStagger(text, 200)), version)).toMatchObject(
    { saved: false, why: "changed-on-disk" },
  );
  expect(await readdir(join(repository, "games"))).toEqual([]);
});

it("refuses a file outside the repository", async () => {
  const { repository } = await makeRepository();
  const { file } = await makeRepository();
  await expect(openGameFile(repository, file)).rejects.toThrow(
    "outside the repository",
  );
  await expect(
    openGameFile(join(repository, "games"), join(repository, "copy.json")),
  ).rejects.toThrow();
});

it.runIf(canLinkFiles)(
  "refuses a link to a file outside the repository",
  async () => {
    const { repository } = await makeRepository();
    const { file } = await makeRepository();
    const link = join(repository, "link.json");
    await symlink(file, link, "file");
    await expect(openGameFile(repository, link)).rejects.toThrow(
      "outside the repository",
    );
  },
);

it("refuses a file in a folder that is a link out of the repository", async () => {
  const { repository } = await makeRepository();
  const other = await makeRepository();
  const link = join(repository, "linked");
  await symlink(join(other.repository, "games"), link, "junction");
  await expect(
    openGameFile(repository, join(link, "game.json")),
  ).rejects.toThrow("outside the repository");
});

it("writes nothing when a folder has become a link since the start", async () => {
  const text = await sampleText();
  const { repository, file } = await makeRepository(text);
  const outside = await temporaryFolder();
  const game = await openGameFile(repository, file);
  const { version } = await game.read();

  await rename(join(repository, "games"), join(repository, "before"));
  await writeFile(join(outside, "game.json"), text);
  await symlink(outside, join(repository, "games"), "junction");

  await expect(
    game.save(parse(withStagger(text, 200)), version),
  ).rejects.toThrow("has moved");
  expect(await readFile(join(outside, "game.json"), "utf8")).toBe(text);
});

it.runIf(canLinkFiles)(
  "follows a link that stays inside, and keeps it",
  async () => {
    const text = await sampleText();
    const { repository, file } = await makeRepository(text);
    await mkdir(join(repository, "links"));
    const link = join(repository, "links", "game.json");
    await symlink(file, link, "file");

    const game = await openGameFile(repository, link);
    const { version } = await game.read();
    await game.save(parse(withStagger(text, 200)), version);

    expect(await readFile(file, "utf8")).toBe(withStagger(text, 200));
    expect(await readdir(join(repository, "links"))).toEqual(["game.json"]);
    expect(await readFile(link, "utf8")).toBe(withStagger(text, 200));
  },
);

it.each([
  ["no JSON", "{"],
  ["no game", '{ "title": "Pocket Lines" }\n'],
])("refuses a file that is %s", async (_name, content) => {
  const { repository, file } = await makeRepository(content);
  await expect(openGameFile(repository, file)).rejects.toThrow("is not a game");
});
