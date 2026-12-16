import { createGamesClient, GamesError, readRecord } from "../games/client";
import { validGameId } from "../targets/service";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import type { SavedDraft } from "./host";

export function operationId() {
  return crypto.randomUUID().replaceAll("-", "");
}

export function requireId(value: unknown) {
  if (!validGameId(value)) throw new Error("Invalid saved game or revision.");
  return value;
}

export function requireNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid history response.");
  return value;
}

export function requireText(value: unknown) {
  if (typeof value !== "string") throw new Error("Invalid history response.");
  return value;
}

export function encodeEditor(value: unknown) {
  return JSON.stringify(value, (_key, value: unknown) =>
    typeof value === "bigint" ? { integer: value.toString() } : value,
  );
}

export async function revisionDefinition(draft: LinesDraft) {
  const source: unknown = JSON.parse(linesAuthoringJson(draft));
  const targets = new TextEncoder().encode(encodeEditor(draft.targets));
  const digest = await crypto.subtle.digest("SHA-256", targets);
  const targetHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return JSON.stringify({ ...readRecord(source), targetHash });
}

export function decodeEditorJson(source: string): unknown {
  return JSON.parse(source, (_key, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      "integer" in value &&
      Object.keys(value).length === 1 &&
      typeof value.integer === "string" &&
      /^-?[0-9]{1,1024}$/u.test(value.integer)
    )
      return BigInt(value.integer);
    return value;
  });
}

export async function readEditor(
  wire: Record<string, unknown>,
): Promise<LinesDraft> {
  if (wire.editor === undefined)
    throw new Error(
      "This revision predates the saved Lines editor. Name a new revision from an editable Lines draft to compare or copy it here.",
    );
  const editor = decodeLinesDraft(decodeEditorJson(requireText(wire.editor)));
  if (
    linesAuthoringJson(editor) !== wire.definition &&
    (await revisionDefinition(editor)) !== wire.definition
  )
    throw new Error(
      "The saved editor data does not match the Lines definition.",
    );
  return editor;
}

function readRevision(raw: unknown, gameId: string) {
  const wire = readRecord(raw);
  if (wire.gameId !== gameId || typeof wire.shared !== "boolean")
    throw new Error("Invalid revision response.");
  return {
    id: requireId(wire.revisionId),
    name: requireText(wire.name),
    version: requireNumber(wire.draftVersion),
    shareVersion: requireNumber(wire.shareVersion),
    shared: wire.shared,
  };
}

export type Revision = ReturnType<typeof readRevision>;

export class LegacyGame extends Error {}

export function createRevisionClient(owner: string) {
  const games = createGamesClient((path, init) => fetch(path, init));

  async function call(operation: object, signal?: AbortSignal) {
    const context = await games.connect(owner, signal);
    return readRecord(await games.versioned(context, operation, signal));
  }

  async function revision(
    gameId: string,
    revisionId: string,
    signal?: AbortSignal,
  ) {
    const wire = await call({ type: "revision", gameId, revisionId }, signal);
    if (wire.gameId !== gameId || wire.revisionId !== revisionId)
      throw new Error("Invalid revision response.");
    return {
      id: revisionId,
      name: requireText(wire.name),
      value: await readEditor(wire),
    };
  }

  return {
    async owned(
      after?: NonNullable<Parameters<typeof games.list>[2]>["after"],
      signal?: AbortSignal,
    ) {
      const context = await games.connect(owner, signal);
      return games.list(context, "owned", after ? { after } : {}, signal);
    },
    async game(gameId: string, signal?: AbortSignal) {
      const context = await games.connect(owner, signal);
      return games.detail(context, gameId, "detail", signal);
    },
    async load(
      id: string,
      signal?: AbortSignal,
    ): Promise<SavedDraft<LinesDraft>> {
      requireId(id);
      const context = await games.connect(owner, signal);
      const game = await games.detail(context, id, "detail", signal);
      if (game.access !== "owner")
        throw new GamesError(
          "game_not_found",
          "This Lines draft is private.",
          404,
        );
      const wire = readRecord(
        await games.versioned(
          context,
          { type: "versionedDraft", gameId: id },
          signal,
        ),
      );
      if (wire.gameId !== id) throw new Error("Invalid draft response.");
      const version = requireNumber(wire.draftVersion);
      if (version === 0)
        throw new LegacyGame(
          "Open this game in Studio 0.x to view its draft or results.",
        );
      if (wire.editor === undefined)
        throw new Error("This Lines draft has no Studio editor data.");
      return { id, title: game.title, version, value: await readEditor(wire) };
    },
    async create(title: string, id: string) {
      const context = await games.connect(owner);
      return (
        await games.send(
          games.prepare(context, {
            type: "create",
            operationId: id,
            title,
            visibility: "private",
          }),
        )
      ).gameId;
    },
    async save(
      gameId: string,
      expectedDraftVersion: number,
      editor: LinesDraft,
      id: string,
    ) {
      const wire = await call({
        type: "saveVersionedDraft",
        gameId,
        operationId: id,
        expectedDraftVersion,
        definition: await revisionDefinition(editor),
        editor: encodeEditor(editor),
      });
      if (
        wire.gameId !== gameId ||
        wire.draftVersion !== expectedDraftVersion + 1
      )
        throw new Error("Invalid save receipt.");
      return expectedDraftVersion + 1;
    },
    async list(gameId: string, signal?: AbortSignal) {
      const revisions: Revision[] = [];
      let before: number | null = null;
      do {
        const wire = await call(
          {
            type: "revisions",
            gameId,
            ...(before === null ? {} : { before }),
          },
          signal,
        );
        if (!Array.isArray(wire.revisions) || wire.revisions.length > 20)
          throw new Error("Invalid revisions response.");
        revisions.push(
          ...wire.revisions.map((row: unknown) => readRevision(row, gameId)),
        );
        const next = wire.next === null ? null : requireNumber(wire.next);
        if (
          next !== null &&
          (next === 0 || (before !== null && next >= before))
        )
          throw new Error("Invalid revision cursor.");
        before = next;
      } while (before !== null && revisions.length < 128);
      return revisions;
    },
    async name(
      gameId: string,
      expectedDraftVersion: number,
      name: string,
      id: string,
    ) {
      const wire = await call({
        type: "nameRevision",
        gameId,
        expectedDraftVersion,
        name,
        operationId: id,
      });
      if (wire.gameId !== gameId || wire.draftVersion !== expectedDraftVersion)
        throw new Error("Invalid revision receipt.");
      return requireId(wire.revisionId);
    },
    revision,
    async copy(gameId: string, revisionId: string, title: string, id: string) {
      await revision(gameId, revisionId);
      const wire = await call({
        type: "copyRevision",
        gameId,
        revisionId,
        title,
        operationId: id,
        requireEditor: true,
      });
      return requireId(wire.gameId);
    },
    async share(
      gameId: string,
      revision: Revision,
      expectedVisibilityRevision: number,
    ) {
      await call({
        type: "setRevisionSharing",
        gameId,
        revisionId: revision.id,
        expectedShareVersion: revision.shareVersion,
        expectedVisibilityRevision,
        shared: !revision.shared,
        operationId: operationId(),
      });
    },
  };
}
