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
