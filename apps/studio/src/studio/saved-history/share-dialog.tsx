import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Revision } from "../../games/revision-client";
import { Skeleton } from "../../stage-kit/skeleton";
import { useCopy } from "../../stage-kit/use-copy";
import { formatTimestamp, sharedLink } from "./helpers";
import type { Share, ShareStep } from "./use-share";
import "./share.css";

export type ShareBlock =
  | { readonly kind: "never" | "archived" | "deleted" }
  | { readonly kind: "pending"; readonly edit: string | undefined };

const stepText: Record<ShareStep, (name: string) => [string, string]> = {
  save: () => ["Save your edits", "Edits saved"],
  name: (name) => ["Name the revision", `Revision “${name}” named`],
  public: () => ["Make the game public", "Game made public"],
  share: () => ["Share the link", "Link shared"],
};

function Steps({
  progress,
  failed,
}: {
  progress: NonNullable<Share["progress"]>;
  failed: boolean;
}) {
  const current = progress.steps.indexOf(progress.step);
  return (
    <ol className="studio-share-steps">
      {progress.steps.map((step, index) => {
        const [todo, done] = stepText[step](progress.name);
        const [status, label] =
          index < current
            ? ["passed", "Done"]
            : index === current && failed
              ? ["failed", "Failed"]
              : ["skipped", "Waiting"];
        return (
          <li key={step} data-waiting={index > current || undefined}>
            <span
              className="ui-status"
              data-status={status}
              role="img"
              aria-label={label}
            />
            <span>
              {index < current
                ? done
                : `${todo}${index === current && !failed ? "…" : ""}`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Manage({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p>
        {title}
        <br />
        <span className="ui-label">{detail}</span>
      </p>
      {children}
    </div>
  );
}

function ShareForm({
  share,
  owner,
  matching,
  unsaved,
  onCancel,
}: {
  share: Share;
  owner: string;
  matching: Revision | undefined;
  unsaved: boolean;
  onCancel: () => void;
}) {
  const { game, revisions, name, setName, error } = share;
  const group = useId();
  const earlier = revisions.filter(({ id }) => id !== matching?.id);
  const [choice, setChoice] = useState<"current" | "earlier">("current");
  const [earlierId, setEarlierId] = useState("");
  const chosen =
    choice === "current"
      ? matching
      : (earlier.find(({ id }) => id === earlierId) ?? earlier[0]);
  const naming = choice === "current" && !matching;
  const isPublic = game?.visibility === "public";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!naming || name.trim()) share.submit(chosen);
      }}
    >
      <div className="studio-share-body">
        {error && (
          <p className="studio-share-error" role="alert">
            {error}
          </p>
        )}
        <fieldset className="studio-share-versions">
          <legend className="studio-preview-sr-only">Version to share</legend>
          <label className="studio-share-version">
            <input
              type="radio"
              name={group}
              checked={choice === "current"}
              onChange={() => setChoice("current")}
            />
            <span>
              <strong>{matching ? matching.name : "Current version"}</strong>
              <span className="ui-label">
                {matching
                  ? "Same as your current version"
                  : unsaved
                    ? "Your unsaved edits are saved first."
                    : "Saved as a named revision."}
              </span>
            </span>
            {!matching && (
              <span className="studio-share-name">
                <span className="ui-label">Revision name</span>
                <input
                  className="ui-field"
                  aria-label="Revision name"
                  maxLength={80}
                  value={name}
                  onFocus={() => setChoice("current")}
                  onChange={(event) => setName(event.target.value)}
                />
              </span>
            )}
          </label>
          {earlier.length > 0 && (
            <label className="studio-share-version">
              <input
                type="radio"
                name={group}
                checked={choice === "earlier"}
                onChange={() => setChoice("earlier")}
              />
              <span>
                <strong>An earlier revision</strong>
              </span>
              {choice === "earlier" && (
                <select
                  className="ui-field"
                  aria-label="Earlier revision"
                  value={chosen?.id ?? ""}
                  onChange={(event) => setEarlierId(event.target.value)}
                >
                  {earlier.map((row) => (
                    <option key={row.id} value={row.id}>
                      {[
                        row.name,
                        formatTimestamp(row.createdAt, true)?.label,
                        row.shared && "Shared",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
        </fieldset>
        <ul className="studio-share-facts" aria-label="What the link gives">
          <li>
            <span className="ui-label">Who can open it</span>
            <span>
              Any signed-in member with the link.{" "}
              {isPublic
                ? "This game is already public."
                : "Sharing makes the game public."}
            </span>
          </li>
          <li>
            <span className="ui-label">What it holds</span>
            <span>
              This version’s design and artwork, to view and copy. Not your
              results, draft or other revisions.
            </span>
          </li>
          <li>
            <span className="ui-label">What it shows</span>
            <span>
              The game’s name, later renames, and your username, {owner}.
            </span>
          </li>
          {game?.hasRuns && (
            <li>
              <span className="ui-label">Original results</span>
              <span>
                This game has results from the original Studio. While it is
                public, other members can find the game and read and copy those
                results through the API, even without the link.
              </span>
            </li>
          )}
        </ul>
        {isPublic && (
          <div className="studio-share-manage">
            <Manage
              title="This game is public"
              detail="Make it private to stop every shared link."
            >
              <button
                type="button"
                className="button button-secondary"
                onClick={share.askPrivate}
              >
                Make private
              </button>
            </Manage>
          </div>
        )}
      </div>
      <div className="ui-dialog-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="button button-primary"
          disabled={naming && !name.trim()}
        >
          {naming && unsaved ? "Save and share" : "Share"}
        </button>
      </div>
    </form>
  );
}

function ShareLink({
  share,
  gameId,
  revision,
  onDone,
}: {
  share: Share;
  gameId: string;
  revision: Revision;
  onDone: () => void;
}) {
  const { state, copy } = useCopy();
  const field = useRef<HTMLInputElement>(null);
  const link = sharedLink(gameId, revision.id);
  useLayoutEffect(() => {
    if (state !== "blocked") return;
    field.current?.focus();
    field.current?.select();
  }, [state]);
  return (
    <>
      <div className="studio-share-body">
        <div>
          <div className="studio-share-link">
            <input
              ref={field}
              className="ui-field"
              readOnly
              aria-label="Share link"
              value={link}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className="button button-primary"
              onClick={() => void copy(link)}
            >
              {state === "copied" ? "Copied" : "Copy link"}
            </button>
          </div>
          <p className="ui-label studio-share-link-note" role="status">
            {state === "blocked"
              ? "This browser blocked copying. The link is selected, so copy it from the field."
              : state === "copied"
                ? "Link copied. Any signed-in member who has it can open this revision."
                : "Any signed-in member with this link can open and copy this revision."}
          </p>
        </div>
        {share.error && (
          <p className="studio-share-error" role="alert">
            {share.error}
          </p>
        )}
        <div className="studio-share-manage">
          {!revision.showOwner && (
            <Manage
              title="Show the game’s name and your username"
              detail="This link shows only the revision’s name."
            >
              <button
                type="button"
                className="button button-secondary"
                disabled={share.busy}
                onClick={() => share.showNames(revision)}
              >
                Show names
              </button>
            </Manage>
          )}
          <Manage
            title="Share another version"
            detail="This link keeps working."
          >
            <button
              type="button"
              className="button button-secondary"
              disabled={share.busy}
              onClick={share.chooseVersion}
            >
              Choose version
            </button>
          </Manage>
          <Manage
            title={`Stop sharing “${revision.name}”`}
            detail="This link stops working. Copies stay with their owners."
          >
            <button
              type="button"
              className="button button-secondary"
              disabled={share.busy}
              onClick={() => share.stopSharing(revision)}
            >
              Stop sharing
            </button>
          </Manage>
          <Manage
            title="Make the game private"
            detail="Every shared link stops working."
          >
            <button
              type="button"
              className="button button-secondary"
              disabled={share.busy}
              onClick={share.askPrivate}
            >
              Make private
            </button>
          </Manage>
        </div>
      </div>
      <div className="ui-dialog-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={share.busy}
          onClick={onDone}
        >
          Done
        </button>
      </div>
    </>
  );
}

const blockText = {
  never: {
    title: "Save this game to share it",
    text: "A link opens a saved version, and this game has never been saved.",
    action: "Save game",
  },
  archived: {
    title: "Restore this game to share it",
    text: "Archived games can’t be shared. Restoring keeps the game private until you share it.",
    action: "Restore game",
  },
  deleted: {
    title: "This game was deleted",
    text: "It was deleted in another tab, so it can’t be shared.",
    action: null,
  },
} as const;

export function ShareDialog({
  share,
  block,
  title,
  gameId,
  owner,
  matching,
  unsaved,
  onClose,
  onUnblock,
  restoreFocus,
}: {
  share: Share;
  block: ShareBlock | undefined;
  title: string;
  gameId: string | undefined;
  owner: string;
  /** The revision that already holds the current saved version. */
  matching: Revision | undefined;
  unsaved: boolean;
  onClose: () => void;
  /** Runs the block's one action and reports why it failed. */
  onUnblock: () => Promise<string>;
  restoreFocus: () => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  const [unblocking, setUnblocking] = useState(false);
  const [unblockError, setUnblockError] = useState("");
  const { view, progress, error, busy, linked } = share;
  const working = view === "working" || busy || unblocking;
  const screen = block?.kind ?? view;
  useEffect(() => {
    // The pressed control went away with its screen, so keep focus here.
    if (!content.current?.contains(document.activeElement))
      content.current?.focus();
    setUnblockError("");
  }, [screen]);

  function action(
    label: string,
    onClick: () => void,
    tone: "primary" | "secondary" | "danger" = "secondary",
  ) {
    return (
      <button
        type="button"
        className={`button button-${tone}`}
        disabled={working}
        onClick={onClick}
      >
        {label}
      </button>
    );
  }

  let heading = `Share “${title}”`;
  let body: ReactNode;
  if (block) {
    const text =
      block.kind === "pending"
        ? {
            title: "Finish your edit to share",
            text: `You have an unapplied ${block.edit ?? "change"}. Apply or discard it, then share.`,
            action: "Review edit",
          }
        : blockText[block.kind];
    heading = text.title;
    body = (
      <>
        <div className="studio-share-body">
          <p>{text.text}</p>
          {unblockError && (
            <p className="studio-share-error" role="alert">
              {unblockError}
            </p>
          )}
        </div>
        <div className="ui-dialog-actions">
          {action(text.action ? "Cancel" : "Close", onClose)}
          {text.action &&
            action(
              text.action,
              () => {
                setUnblocking(true);
                setUnblockError("");
                void onUnblock().then((failure) => {
                  setUnblockError(failure);
                  setUnblocking(false);
                });
              },
              "primary",
            )}
        </div>
      </>
    );
  } else if (view === "form") {
    body = (
      <ShareForm
        share={share}
        owner={owner}
        matching={matching}
        unsaved={unsaved}
        onCancel={onClose}
      />
    );
  } else if (view === "link" && linked && gameId) {
    heading = `“${linked.name}” is shared`;
    body = (
      <ShareLink
        share={share}
        gameId={gameId}
        revision={linked}
        onDone={onClose}
      />
    );
  } else if (view === "private") {
    heading = `Make “${title}” private?`;
    body = (
      <>
        <p className="ui-dialog-description">
          Every shared link to this game stops working. Making the game public
          again doesn’t bring them back. You would need to share each revision
          again. Copies that other members already made stay theirs.
        </p>
        {error && (
          <p className="studio-share-error" role="alert">
            {error}
          </p>
        )}
        <div className="ui-dialog-actions">
          {action("Cancel", share.cancelPrivate)}
          {action("Make private", share.makePrivate, "danger")}
        </div>
      </>
    );
  } else if (progress && view === "working") {
    heading = `Sharing “${progress.name}”`;
    body = (
      <>
        <div className="studio-share-body" role="status">
          <Steps progress={progress} failed={false} />
        </div>
        <div className="ui-dialog-actions">{action("Cancel", onClose)}</div>
      </>
    );
  } else if (progress && (view === "failed" || view === "resumed")) {
    heading = `“${progress.name}” isn’t shared yet`;
    const visibility = share.game?.visibility;
    const access =
      visibility === "public"
        ? " The game is already public."
        : visibility === undefined
          ? " The game may already be public."
          : "";
    const last = progress.step === progress.steps.at(-1);
    body = (
      <>
        <div className="studio-share-body">
          <Steps progress={progress} failed />
          {view === "failed" ? (
            <p className="studio-share-error" role="alert">
              {error}
              {access}
            </p>
          ) : (
            <p>
              Sharing stopped before {last ? "the last step" : "it finished"}.
              {access} Try again to finish with “{progress.name}”.
            </p>
          )}
        </div>
        <div className="ui-dialog-actions">
          {access && action("Make private", share.askPrivate)}
          {action("Close", onClose)}
          {action("Try again", share.retry, "primary")}
        </div>
      </>
    );
  } else if (view === "load-error") {
    body = (
      <>
        <div className="studio-share-body">
          <p className="studio-share-error" role="alert">
            Studio could not read this game and its revisions.
          </p>
        </div>
        <div className="ui-dialog-actions">
          {action("Cancel", onClose)}
          {action("Try again", share.reload, "primary")}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <div className="studio-share-body">
          <Skeleton rows={4} label="Loading this game’s revisions" />
        </div>
        <div className="ui-dialog-actions">{action("Cancel", onClose)}</div>
      </>
    );
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !working) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className="ui-scrim ui-confirm-scrim"
          data-studio-dialog=""
        />
        <Dialog.Content
          ref={content}
          className="ui-dialog ui-dialog-sheet studio-share-dialog"
          data-studio-dialog=""
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          <Dialog.Title className="ui-heading ui-dialog-title">
            {heading}
          </Dialog.Title>
          {body}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
