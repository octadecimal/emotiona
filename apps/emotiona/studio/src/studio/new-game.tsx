import { fieldClassName } from "@slotbench/ui/field";
import { dialogClassName, dialogActionsClassName } from "@slotbench/ui/dialog";
import { buttonClassName, Button } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import type { StudioSource } from "../model/registry";
import { FieldError } from "@slotbench/ui/field-error";
import { startingPointCopy } from "./starting-point-copy";
import "./saved-history.css";
import "./new-game.css";

const nameError = "Enter a name of up to 80 characters.";
const nameLimit = 80;

export function NewGameDialog({
  sources,
  initial,
  opener,
  onCancel,
  onCreate,
}: {
  sources: readonly StudioSource[];
  initial: StudioSource;
  opener: HTMLElement;
  onCancel: () => void;
  onCreate: (source: StudioSource, name: string) => void;
}) {
  const [source, setSource] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [typed, setTyped] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const created = useRef(false);
  const trimmed = name.trim();
  const invalid = submitted && (!trimmed || trimmed.length > nameLimit);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className={dialogClassName({ part: "modalBackdrop" })}
          data-studio-dialog=""
        />
        <Dialog.Content
          className={dialogClassName({
            part: "sheet",
            className: "studio-new-game",
          })}
          data-studio-dialog=""
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // A phone keeps its keyboard closed until the field is tapped.
            if (window.matchMedia("(min-width: 641px)").matches) {
              field.current?.focus();
              field.current?.select();
            } else title.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (
              !created.current &&
              opener.isConnected &&
              !opener.closest("[hidden], [inert]")
            )
              opener.focus();
          }}
        >
          <Dialog.Title
            ref={title}
            tabIndex={-1}
            className={dialogClassName({ part: "title" })}
          >
            New game
          </Dialog.Title>
          <Dialog.Description
            className={dialogClassName({ part: "description" })}
          >
            Opens a new draft. Save it to keep your changes.
          </Dialog.Description>
          <form
            className="studio-lifecycle-dialog-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (created.current) return;
              setSubmitted(true);
              if (!trimmed || trimmed.length > nameLimit) {
                field.current?.focus();
                return;
              }
              created.current = true;
              onCreate(source, trimmed);
            }}
          >
            <div className="studio-new-game-name">
              <label className="studio-lifecycle-field">
                Game name
                <input
                  ref={field}
                  className={fieldClassName()}
                  name="name"
                  maxLength={nameLimit}
                  autoComplete="off"
                  value={name}
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? "new-game-error" : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    setTyped(true);
                  }}
                />
              </label>
              <FieldError id="new-game-error">
                {invalid && nameError}
              </FieldError>
            </div>
            <fieldset className="studio-new-game-sources">
              <legend>Start from</legend>
              <div className="studio-new-game-list">
                {sources.map((choice) => {
                  const [label, kind, description] = startingPointCopy(choice);
                  return (
                    <label key={choice.id} className="studio-new-game-source">
                      <input
                        type="radio"
                        name="source"
                        value={choice.id}
                        checked={choice.id === source.id}
                        onChange={() => {
                          setSource(choice);
                          if (!typed || !trimmed) {
                            setName(choice.name);
                            setTyped(false);
                          }
                        }}
                      />
                      <span className="studio-new-game-title">{label}</span>
                      <span className="studio-new-game-description">
                        {description}
                      </span>
                      <span className="studio-new-game-kind">{kind}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className={dialogActionsClassName()}>
              <Dialog.Close
                type="button"
                className={buttonClassName({ variant: "secondary" })}
              >
                Cancel
              </Dialog.Close>
              <Button type="submit" variant="primary">
                Create draft
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
