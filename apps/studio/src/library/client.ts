import { createGamesClient, readRecord } from "../games/client";
import {
  encodeEditor,
  readEditor,
  requireId,
  requireText,
  revisionDefinition,
} from "../studio-preview/revision-client";
import type { LinesDraft } from "../studio-preview/lines-draft";

export type ImportFormat = "definition" | "reelTable" | "paytable";
export type LibraryRevision = {
  gameId: string;
  revisionId: string;
  title: string;
};

export function createLibraryClient(owner: string) {
  const games = createGamesClient((path, init) => fetch(path, init));
  async function call(operation: object, signal?: AbortSignal) {
    const context = await games.connect(owner, signal);
    return readRecord(await games.versioned(context, operation, signal));
  }
  async function material(value: LinesDraft) {
    return {
      definition: await revisionDefinition(value),
      editor: encodeEditor(value),
    };
  }

  return {
    async list(signal?: AbortSignal) {
      const { templates } = await call({ type: "listStudioTemplates" }, signal);
      if (!Array.isArray(templates) || templates.length > 32)
        throw new Error("Invalid template list.");
      return Array.from(templates, (entry: unknown) => {
        const { id, title } = readRecord(entry);
        return { id: requireId(id), title: requireText(title) };
      });
    },
    async read(templateId: string) {
      const wire = await call({ type: "studioTemplate", templateId });
      if (wire.id !== templateId) throw new Error("Invalid template response.");
      const origin = readRecord(wire.origin);
      return {
        value: await readEditor(wire),
        title: requireText(wire.title),
        origin:
          origin.kind === "revision"
            ? requireText(origin.title)
            : "Studio draft",
      };
    },
    async save(templateId: string, title: string, value: LinesDraft) {
      await call({
        type: "saveStudioTemplate",
        templateId,
        title,
        ...(await material(value)),
      });
    },
    async saveRevision(templateId: string, revision: LibraryRevision) {
      await call({
        type: "saveStudioRevisionTemplate",
        templateId,
        ...revision,
      });
    },
    async remove(templateId: string) {
      await call({ type: "removeStudioTemplate", templateId });
    },
    async fork(templateId: string, title: string, operationId: string) {
      return requireId(
        (
          await call({
            type: "forkStudioTemplate",
            templateId,
            title,
            operationId,
          })
        ).gameId,
      );
    },
    async importDraft(
      title: string,
      value: LinesDraft,
      format: ImportFormat,
      operationId: string,
    ) {
      return requireId(
        (
          await call({
            type: "importStudioDraft",
            title,
            format,
            operationId,
            ...(await material(value)),
          })
        ).gameId,
      );
    },
  };
}

export type LibraryClient = ReturnType<typeof createLibraryClient>;
