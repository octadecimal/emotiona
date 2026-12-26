import type * as Files from "node:fs/promises";
import {
  open,
  readdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type * as Prettier from "prettier";
import { format } from "prettier";
import { expect, it, vi } from "vitest";
import { openGameFile } from "./game-file.ts";
import {
  makeRepository,
  sampleText,
  temporaryFolder,
} from "./studio.test-support.ts";

// What happens in the middle of a save. The mocks do the real work, and let a test do
// something else at that moment.
vi.mock("prettier", async (original) => {
  const prettier = await original<typeof Prettier>();
  return { ...prettier, format: vi.fn(prettier.format) };
});
vi.mock("node:fs/promises", async (original) => {
  const files = await original<typeof Files>();
  return { ...files, open: vi.fn(files.open), rename: vi.fn(files.rename) };
});
const prettier = await vi.importActual<typeof Prettier>("prettier");
const files = await vi.importActual<typeof Files>("node:fs/promises");

/** A save of a changed setting that is ready to start. */
async function changedGame() {
  const text = await sampleText();
  const place = await makeRepository(text);
  const game = await openGameFile(place.repository, place.file);
  const { version } = await game.read();
  const after = text.replace('"stagger": 140', '"stagger": 200');
  vi.mocked(open).mockClear();
  vi.mocked(rename).mockClear();
  return {
    ...place,
    text,
    after,
    names: () => readdir(join(place.repository, "games")),
    save: () => game.save(JSON.parse(after), version),
  };
}

function duringFormat(work: () => Promise<unknown>) {
  vi.mocked(format).mockImplementationOnce(async (...given) => {
    await work();
    return prettier.format(...given);
  });
}

const inUse = (code: string) =>
  Object.assign(new Error(`${code}: C:\\secret\\game.json`), { code });

it("keeps what someone else writes during a save", async () => {
  const { file, save, names } = await changedGame();
  duringFormat(() => writeFile(file, "Someone else's.\n"));
  expect(await save()).toMatchObject({ saved: false, why: "changed-on-disk" });
  expect(await readFile(file, "utf8")).toBe("Someone else's.\n");
  expect(await names()).toEqual(["game.json"]);
});

it("writes nothing outside when the folder becomes a link during a save", async () => {
  const { repository, text, save } = await changedGame();
  const outside = await temporaryFolder();
  await writeFile(join(outside, "game.json"), text);
  duringFormat(async () => {
    await files.rename(join(repository, "games"), join(repository, "before"));
    await symlink(outside, join(repository, "games"), "junction");
  });
  await expect(save()).rejects.toThrow("has moved");
  expect(await readFile(join(outside, "game.json"), "utf8")).toBe(text);
  // Not even the temporary file.
  expect(open).not.toHaveBeenCalled();
});

it.each(["EPERM", "EBUSY", "EACCES"])(
  "waits a moment for a file that is in use (%s)",
  async (code) => {
    const { file, after, save, names } = await changedGame();
    vi.mocked(rename)
      .mockRejectedValueOnce(inUse(code))
      .mockRejectedValueOnce(inUse(code));
    expect(await save()).toMatchObject({ saved: true });
    expect(rename).toHaveBeenCalledTimes(3);
    expect(await readFile(file, "utf8")).toBe(after);
    expect(await names()).toEqual(["game.json"]);
  },
);

it("looks at the file again before each try", async () => {
  const { file, save, names } = await changedGame();
  vi.mocked(rename).mockImplementationOnce(async () => {
    await writeFile(file, "Someone else's.\n");
    throw inUse("EPERM");
  });
  expect(await save()).toMatchObject({ saved: false, why: "changed-on-disk" });
  expect(await readFile(file, "utf8")).toBe("Someone else's.\n");
  expect(await names()).toEqual(["game.json"]);
});

it("gives up after a while, and says that the file is in use", async () => {
  const { file, text, save, names } = await changedGame();
  vi.mocked(rename).mockRejectedValue(inUse("EPERM"));
  const saved = await save();
  vi.mocked(rename).mockImplementation(files.rename);
  expect(saved).toEqual({
    saved: false,
    why: "refused",
    message: expect.stringContaining("in use") as string,
  });
  expect(JSON.stringify(saved)).not.toContain("secret");
  expect(await readFile(file, "utf8")).toBe(text);
  expect(await names()).toEqual(["game.json"]);
});

it("does not try again after another kind of failure", async () => {
  const { text, file, save, names } = await changedGame();
  vi.mocked(rename).mockRejectedValueOnce(inUse("ENOSPC"));
  await expect(save()).rejects.toThrow("ENOSPC");
  expect(rename).toHaveBeenCalledTimes(1);
  expect(await readFile(file, "utf8")).toBe(text);
  expect(await names()).toEqual(["game.json"]);
});
