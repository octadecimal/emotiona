import { expect, test } from "vitest";
import { createStudioDraft } from "./draft";

function undoneDraft() {
  const draft = createStudioDraft(1, Number, "base");
  draft.edit("Original edit", () => 2);
  draft.undo();
  return draft;
}

test("redo settles an unchanged gesture and restores the undone revision", () => {
  const draft = undoneDraft();
  const edit = draft.beginEdit("Unchanged gesture");
  edit.update(() => 3);
  edit.update(() => 1);

  draft.redo();
  edit.update(() => 4);
  expect(draft.revision.get().value).toBe(2);
  expect(draft.history.get()).toEqual({
    labels: ["Opened draft", "Original edit"],
    position: 1,
  });
});

test("redo keeps an open changed gesture and replaces the old redo branch", () => {
  const draft = undoneDraft();
  const edit = draft.beginEdit("New edit");
  edit.update(() => 3);

  draft.redo();
  edit.update(() => 4);
  expect(draft.revision.get().value).toBe(3);
  expect(draft.history.get()).toEqual({
    labels: ["Opened draft", "New edit"],
    position: 1,
  });
});

function editedDraft() {
  const draft = createStudioDraft(0, Number, "base");
  draft.edit("Earlier edit", () => 1);
  draft.edit("Change", () => 2);
  return draft;
}

test("a hold on saving covers a replacement only while it is in the draft's past", () => {
  const draft = editedDraft();
  draft.holdSaving("replaced");
  draft.edit("Later edit", () => 3);
  draft.undo();
  expect(draft.savingHeld.get()).toBe("replaced");
  draft.undo();
  expect(draft.savingHeld.get()).toBeNull();
  draft.redo();
  expect(draft.savingHeld.get()).toBe("replaced");
  draft.redo();
  expect(draft.savingHeld.get()).toBe("replaced");

  draft.undo();
  draft.undo();
  draft.edit("Instead", () => 4);
  expect(draft.savingHeld.get()).toBeNull();
});

test("a hold on saving covers a replacement again on Redo after an earlier edit was saved", () => {
  const draft = editedDraft();
  draft.holdSaving("replaced");
  draft.undo();
  draft.markSaved(1);
  draft.redo();
  expect(draft.savingHeld.get()).toBe("replaced");
  draft.markSaved(2);
  draft.edit("Later edit", () => 3);
  expect(draft.savingHeld.get()).toBeNull();
});

test("a hold on saving stays after a conflict wherever Undo goes, until a save", () => {
  const draft = editedDraft();
  draft.markSaved(9);
  draft.holdSaving("conflict");
  draft.undo();
  draft.undo();
  expect(draft.savingHeld.get()).toBe("conflict");
  draft.edit("Instead", () => 4);
  expect(draft.savingHeld.get()).toBe("conflict");
  draft.markSaved(4);
  draft.edit("Later edit", () => 5);
  expect(draft.savingHeld.get()).toBeNull();
});

test("a hold on saving stays after a conflict once Undo takes a replacement away", () => {
  const draft = editedDraft();
  draft.holdSaving("replaced");
  draft.markSaved(9);
  draft.holdSaving("conflict");
  draft.undo();
  expect(draft.savingHeld.get()).toBe("conflict");
  draft.markSaved(1);
  draft.redo();
  expect(draft.savingHeld.get()).toBe("replaced");
});
