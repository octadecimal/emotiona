import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ComponentType } from "react";
import { GamesError, isSessionFailure } from "../games/client";
import type { GameEntry } from "../games/client";
import { createLibraryClient } from "../library/client";
import type { LibraryClient } from "../library/client";
import { PersonalLibrary } from "../library/library";
import { validGameId } from "../targets/service";
import { useStudioValue } from "./draft";
import type { PreviewHistoryProps, PreviewPersistence } from "./host";
import {
  decodeLinesDraft,
  withoutFreeSpins,
  withoutGridEffects,
} from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import {
  createRevisionClient,
  encodeEditor,
  LegacyGame,
  operationId,
} from "./revision-client";
import type { Revision } from "./revision-client";
import { RunHistory } from "./run-history";
import type { RunHistoryProps } from "./run-history";
import { DraftHistorySlot, useReportDraftConflict } from "./shell";
import "./saved-history.css";

type Client = ReturnType<typeof createRevisionClient>;

function message(error: unknown) {
  if (error instanceof GamesError && error.code === "game_revision_conflict")
    return "A newer draft was saved elsewhere. Your edits are still in this tab.";
  return error instanceof Error
    ? error.message
    : "Studio could not finish the request.";
}

function revisionPreference(owner: string, game: string) {
  return `emotiona:studio:revision:${owner}:${game}`;
}

function remembered(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function remember(key: string, id: string) {
  try {
    localStorage.setItem(key, id);
  } catch {
    /* The current tab can still select revisions. */
  }
}

function sharedLink(game: string, revision: string) {
  const url = new URL("/", window.location.origin);
  url.searchParams.set("studio-share", game);
  url.searchParams.set("revision", revision);
  return url.href;
}

function SavedChooser({
  client,
  library,
  open,
}: {
  client: Client;
  library: LibraryClient;
  open: PreviewOpen;
}) {
  const [games, setGames] = useState<GameEntry[]>([]);
  type After = NonNullable<Parameters<Client["owned"]>[0]>;
  const [next, setNext] = useState<After>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [choice, setChoice] = useState("");
  const [sharedTitle, setSharedTitle] = useState("");
  const sharedCopy = useRef<{ title: string; key: string } | null>(null);
  const query = new URLSearchParams(window.location.search);
  const sharedGame = query.get("studio-share");
  const sharedRevision = query.get("revision");

  useEffect(() => {
    const abort = new AbortController();
    void client.owned(undefined, abort.signal).then(
      (page) => {
        setGames(page.games);
        setNext(page.next ?? undefined);
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setError(message(error));
      },
    );
    if (validGameId(sharedGame) && validGameId(sharedRevision)) {
      void client.revision(sharedGame, sharedRevision, abort.signal).then(
        (revision) => setSharedTitle(revision.name),
        (error: unknown) => {
          if (!abort.signal.aborted) setError(message(error));
        },
      );
    }
    return () => abort.abort();
  }, [client, sharedGame, sharedRevision]);

  async function action(work: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await work();
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="studio-saved-controls" aria-label="Saved Lines drafts">
      {validGameId(sharedGame) &&
        validGameId(sharedRevision) &&
        sharedTitle && (
          <div>
            <p>Shared revision · {sharedTitle}</p>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                void action(async () => {
                  sharedCopy.current ??= {
                    title: sharedTitle,
                    key: operationId(),
                  };
                  const id = await client.copy(
                    sharedGame,
                    sharedRevision,
                    sharedCopy.current.title,
                    sharedCopy.current.key,
                  );
                  const saved = await client.load(id);
                  const url = new URL(window.location.href);
                  url.searchParams.delete("studio-share");
                  url.searchParams.delete("revision");
                  window.history.replaceState(window.history.state, "", url);
                  open(saved);
                })
              }
            >
              Copy shared revision
            </button>
          </div>
        )}
      {games.length > 0 && (
        <form
          className="studio-saved-controls"
          onSubmit={(event) => {
            event.preventDefault();
            void action(async () => {
              try {
                open(await client.load(choice));
              } catch (error) {
                if (!(error instanceof LegacyGame)) throw error;
                window.location.assign(`/games/${choice}`);
              }
            });
          }}
        >
          <label>
            Saved game
            <select
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">Choose a game</option>
              {games.map((game) => (
                <option key={game.gameId} value={game.gameId}>
                  {game.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={!choice || pending}>
            Open saved game
          </button>
          {next && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                void action(async () => {
                  const page = await client.owned(next);
                  setGames([...games, ...page.games]);
                  setNext(page.next ?? undefined);
                })
              }
            >
              More games
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <PersonalLibrary
        client={library}
        open={async (id) => open(await client.load(id))}
        {...(validGameId(sharedGame) &&
          validGameId(sharedRevision) &&
          sharedTitle && {
            shared: {
              gameId: sharedGame,
              revisionId: sharedRevision,
              title: sharedTitle,
            },
          })}
      />
    </section>
  );
}

type PreviewOpen = (saved: Awaited<ReturnType<Client["load"]>>) => void;

const groups = [
  { label: "Symbol labels and icons", key: "presentation" },
  { label: "Paths", key: "lines" },
  { label: "Paytable and win rules", key: "payouts" },
  { label: "Free Spins", key: "features" },
  { label: "Target mix", key: "targets" },
] as const;
type Group = (typeof groups)[number]["key"];

function parts(draft: LinesDraft) {
  return {
    presentation: draft.symbols.map(({ id, name, icon, color }) => ({
      id,
      name,
      icon,
      color,
    })),
    lines: draft.lines,
    payouts: {
      awards: draft.awards,
      paytable: draft.paytable,
      winRules: draft.winRules,
      autoFreeSpinsWinRules: draft.autoFreeSpinsWinRules,
      autoGridEffectsWinRules: draft.autoGridEffectsWinRules,
    },
    features: {
      freeSpins: draft.freeSpins,
      featureWeights: draft.featureWeights,
      gridEffects: draft.gridEffects,
    },
    targets: draft.targets,
  };
}

function adopt(
  current: LinesDraft,
  source: LinesDraft,
  choices: readonly Group[],
) {
  const adopted = parts(source);
  if (
    choices.includes("presentation") &&
    (current.symbols.length !== source.symbols.length ||
      current.symbols.some(
        (symbol) => !source.symbols.some(({ id }) => id === symbol.id),
      ))
  )
    throw new Error(
      "The symbol IDs differ. Fork the revision to keep its symbols.",
    );
  const adoptPayouts = choices.includes("payouts");
  const adoptFeatures = choices.includes("features");
  if (adoptPayouts && !adoptFeatures && current.freeSpins && !source.winRules)
    throw new Error(
      "This revision has no Win Rules. Also adopt Free Spins to remove the feature, or keep the current Paytable and win rules.",
    );
  if (adoptPayouts && !adoptFeatures && current.gridEffects && !source.winRules)
    throw new Error(
      "This revision has no Win Rules. Also adopt Grid Effects to remove the feature, or keep the current Paytable and win rules.",
    );
  if (
    adoptPayouts &&
    source.awards.some(
      (award) =>
        !current.symbols.some(
          (symbol) => symbol.enabled && symbol.id === award.symbolId,
        ),
    )
  )
    throw new Error(
      "Enable the symbols used by these awards before adopting the paytable.",
    );
  const freeSpinsBase =
    adoptFeatures && !source.freeSpins ? withoutFreeSpins(current) : current;
  const base =
    adoptFeatures && !source.gridEffects
      ? withoutGridEffects(freeSpinsBase)
      : freeSpinsBase;
  return decodeLinesDraft({
    ...base,
    ...(adoptPayouts && {
      ...adopted.payouts,
      autoFreeSpinsWinRules: adoptFeatures
        ? source.autoFreeSpinsWinRules
        : undefined,
      autoGridEffectsWinRules: adoptFeatures
        ? source.autoGridEffectsWinRules
        : undefined,
    }),
    ...(adoptFeatures && adopted.features),
    ...(choices.includes("presentation") && {
      symbols: current.symbols.map((symbol) => ({
        ...symbol,
        ...adopted.presentation.find(({ id }) => id === symbol.id),
      })),
    }),
    ...(choices.includes("lines") && { lines: adopted.lines }),
    ...(choices.includes("targets") && { targets: adopted.targets }),
  });
}

function SavedHistory({
  owner,
  client,
  library,
  draft,
  saved,
  name,
  attach,
  open,
  close,
  RunHistoryView,
}: PreviewHistoryProps<LinesDraft> & {
  owner: string;
  client: Client;
  library: LibraryClient;
  RunHistoryView: ComponentType<RunHistoryProps>;
}) {
  const [title, setTitle] = useState(name);
  const [revisionName, setRevisionName] = useState("");
  const [forkTitle, setForkTitle] = useState("");
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [selected, setSelected] = useState(() =>
    saved ? remembered(revisionPreference(owner, saved.id)) : "",
  );
  const [comparison, setComparison] =
    useState<Awaited<ReturnType<Client["revision"]>>>();
  const [choices, setChoices] = useState<Group[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [manual, setManual] = useState(false);
  const [show, setShow] = useState(false);
  const [publicVersion, setPublicVersion] = useState<number>();
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const history = useStudioValue(draft.history);
  const current = useStudioValue(draft.revision).value;
  const gameId = saved?.id;
  const active = revisions.find(({ id }) => id === selected);
  const saveRetry = useRef<{
    id: string;
    title: string;
    gameId: string | undefined;
    version: number;
    value: LinesDraft;
  } | null>(null);
  const namedRetry = useRef<{ name: string; key: string } | null>(null);
  const forkRetry = useRef<{
    name: string;
    revision: string;
    key: string;
  } | null>(null);

  useEffect(() => {
    if (!gameId) return;
    const abort = new AbortController();
    void client
      .list(gameId, abort.signal)
      .then(setRevisions, (error: unknown) => {
        if (!abort.signal.aborted) setError(message(error));
      });
    return () => abort.abort();
  }, [gameId, client]);

  async function doWork(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (error) {
      setError(message(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function save() {
    draft.finishEdit();
    const value = draft.revision.get().value;
    let attempt = saveRetry.current ?? {
      id: operationId(),
      title: saved?.title ?? title.trim(),
      gameId,
      version: saved?.version ?? 0,
      value,
    };
    saveRetry.current = attempt;
    try {
      const id =
        attempt.gameId ?? (await client.create(attempt.title, attempt.id));
      attempt = { ...attempt, gameId: id };
      saveRetry.current = attempt;
      const version = await client.save(
        id,
        attempt.version,
        attempt.value,
        attempt.id,
      );
      draft.markSaved(attempt.value);
      attach({ id, title: attempt.title, value: attempt.value, version });
      saveRetry.current = null;
      setStatus("Draft saved");
      setManual(false);
    } catch (error) {
      if (
        error instanceof GamesError &&
        error.code === "game_revision_conflict"
      ) {
        saveRetry.current = null;
        setConflict(true);
      }
      throw error;
    }
  }

  const autosave = useEffectEvent(() => {
    if (!busyRef.current) void doWork(save);
  });
  useEffect(() => {
    if (
      !gameId ||
      !dirty ||
      pending ||
      conflict ||
      manual ||
      saveRetry.current ||
      busy
    )
      return;
    const timer = window.setTimeout(autosave, 750);
    return () => window.clearTimeout(timer);
  }, [gameId, dirty, pending, conflict, history, busy, manual]);

  function select(value: string) {
    setSelected(value);
    setComparison(undefined);
    setChoices([]);
    if (gameId) remember(revisionPreference(owner, gameId), value);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!conflict && !pending) void doWork(save);
  }

  useReportDraftConflict(conflict, error);

  const currentParts = comparison ? parts(current) : null;
  const compared = comparison ? parts(comparison.value) : null;

  return (
    <section
      className="studio-saved-controls studio-draft-saved-section"
      aria-label="Saved draft and history"
    >
      <form className="studio-saved-form" onSubmit={submit}>
        {!saved && (
          <label>
            Draft name
            <input
              maxLength={80}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        )}
        <button
          type="submit"
          className="studio-preview-primary studio-preview-full"
          disabled={busy || pending || conflict || (!saved && !title.trim())}
        >
          {saveRetry.current ? "Retry save" : "Save draft"}
        </button>
        {saved && (
          <span className="studio-saved-status" role="status">
            {dirty ? "Unsaved edits" : status || "Draft saved"}
          </span>
        )}
      </form>
      {conflict && gameId && (
        <div className="studio-saved-conflict">
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            disabled={busy || pending}
            onClick={() =>
              void doWork(async () => {
                const latest = await client.load(gameId);
                draft.markSaved(latest.value);
                attach(latest);
                setComparison({
                  id: gameId,
                  name: "latest saved draft",
                  value: latest.value,
                });
                setChoices([]);
                setShow(true);
                setManual(true);
                setConflict(false);
                setStatus("Review the comparison before saving");
              })
            }
          >
            Compare with latest saved draft
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <DraftHistorySlot />
      <div className="studio-preview-line studio-saved-secondary">
        {gameId && (
          <button
            type="button"
            className="studio-preview-outline"
            aria-expanded={show}
            onClick={() => setShow(!show)}
          >
            Saved history
          </button>
        )}
        {gameId && (
          <button
            type="button"
            className="studio-preview-outline"
            disabled={busy || pending || dirty}
            onClick={close}
          >
            Open another Lines draft
          </button>
        )}
        <PersonalLibrary
          client={library}
          draft={draft}
          name={name}
          {...(saved && { sourceGameId: saved.id })}
          open={async (id) => {
            const copy = await client.load(id);
            draft.finishEdit();
            if (draft.dirty.get() || draft.pending.get())
              throw new Error(
                "Your copy was created. Save your changes, then open the copy.",
              );
            open(copy);
          }}
        />
      </div>
      {show && gameId && saved && (
        <div className="studio-saved-history">
          <h2>Named revisions</h2>
          <form
            className="studio-saved-controls"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.dirty.get() || draft.pending.get()) return;
              void doWork(async () => {
                if (namedRetry.current?.name !== revisionName)
                  namedRetry.current = {
                    name: revisionName,
                    key: operationId(),
                  };
                select(
                  await client
                    .name(
                      gameId,
                      saved.version,
                      revisionName,
                      namedRetry.current.key,
                    )
                    .catch((error: unknown) => {
                      if (
                        error instanceof GamesError &&
                        error.code === "game_revision_conflict"
                      ) {
                        namedRetry.current = null;
                        setConflict(true);
                      }
                      throw error;
                    }),
                );
                namedRetry.current = null;
                setRevisionName("");
                setRevisions(await client.list(gameId));
              });
            }}
          >
            <label>
              Revision name
              <input
                maxLength={80}
                value={revisionName}
                onChange={(event) => setRevisionName(event.target.value)}
              />
            </label>
            <button
              type="submit"
              disabled={
                busy || dirty || pending || conflict || !revisionName.trim()
              }
            >
              Name revision
            </button>
          </form>
          {revisions.length > 0 && (
            <label>
              Revision
              <select
                value={selected}
                onChange={(event) => select(event.target.value)}
              >
                <option value="">Choose a revision</option>
                {revisions.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {active && (
            <div className="studio-saved-controls">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void doWork(async () => {
                    setComparison(undefined);
                    setChoices([]);
                    setComparison(await client.revision(gameId, active.id));
                  })
                }
              >
                Compare with current draft
              </button>
              <label>
                Fork name
                <input
                  maxLength={80}
                  placeholder={`${active.name} copy`}
                  value={forkTitle}
                  onChange={(event) => setForkTitle(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={busy || dirty || pending}
                onClick={() =>
                  void doWork(async () => {
                    const name =
                      forkTitle.trim() || `${active.name.slice(0, 74)} copy`;
                    if (
                      forkRetry.current?.revision !== active.id ||
                      forkRetry.current.name !== name
                    )
                      forkRetry.current = {
                        name,
                        revision: active.id,
                        key: operationId(),
                      };
                    const id = await client.copy(
                      gameId,
                      active.id,
                      name,
                      forkRetry.current.key,
                    );
                    open(await client.load(id));
                  })
                }
              >
                Fork revision
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void doWork(async () => {
                    const game = await client.game(gameId);
                    if (game.access !== "owner" || game.visibility !== "public")
                      throw new Error(
                        "Make this game public in existing Studio settings before sharing its revision.",
                      );
                    setPublicVersion(game.visibilityRevision);
                    await client.share(gameId, active, game.visibilityRevision);
                    setRevisions(await client.list(gameId));
                  })
                }
              >
                {active.shared ? "Stop sharing revision" : "Share revision"}
              </button>
              {active.shared && (
                <a href={sharedLink(gameId, active.id)}>Shared revision link</a>
              )}
              {publicVersion !== undefined && active.shared && (
                <span role="status">Revision shared</span>
              )}
            </div>
          )}
          {comparison && compared && currentParts && (
            <fieldset>
              <legend>Compare {comparison.name} with current draft</legend>
              {groups.map(({ label, key }) => {
                const changed =
                  encodeEditor(currentParts[key]) !==
                    encodeEditor(compared[key]) ||
                  (key === "features" &&
                    (currentParts.payouts.autoFreeSpinsWinRules !==
                      compared.payouts.autoFreeSpinsWinRules ||
                      currentParts.payouts.autoGridEffectsWinRules !==
                        compared.payouts.autoGridEffectsWinRules));
                const name =
                  key === "features" &&
                  (currentParts.features.gridEffects ||
                    compared.features.gridEffects)
                    ? currentParts.features.freeSpins ||
                      compared.features.freeSpins
                      ? "Features"
                      : "Grid Effects"
                    : label;
                return (
                  <label key={key}>
                    <input
                      type="checkbox"
                      disabled={!changed}
                      checked={changed && choices.includes(key)}
                      onChange={(event) =>
                        setChoices(
                          event.target.checked
                            ? [...choices, key]
                            : choices.filter((item) => item !== key),
                        )
                      }
                    />
                    {name} · {changed ? "Changed" : "Same"}
                  </label>
                );
              })}
              {choices.includes("targets") && (
                <p>
                  The adopted threshold uses this draft’s maximum return policy.
                </p>
              )}
              <button
                type="button"
                disabled={pending || busy || !choices.length}
                onClick={() => {
                  setError("");
                  try {
                    draft.edit(`Adopt from ${comparison.name}`, (value) =>
                      adopt(value, comparison.value, choices),
                    );
                    setChoices([]);
                  } catch (error) {
                    setError(message(error));
                  }
                }}
              >
                Adopt selected changes
              </button>
            </fieldset>
          )}
          <RunHistoryView owner={owner} draft={current} gameId={gameId} />
        </div>
      )}
    </section>
  );
}

export function createPreviewPersistence(
  owner: string,
  RunHistoryView: ComponentType<RunHistoryProps> = RunHistory,
): PreviewPersistence<LinesDraft> {
  const client = createRevisionClient(owner);
  const library = createLibraryClient(owner);
  return {
    load: (id, signal) => client.load(id, signal),
    accessDenied: (error) =>
      isSessionFailure(error) ||
      (error instanceof GamesError && error.status === 404),
    Chooser: ({ open }) => (
      <SavedChooser client={client} library={library} open={open} />
    ),
    History: (props) => (
      <SavedHistory
        {...props}
        client={client}
        library={library}
        owner={owner}
        RunHistoryView={RunHistoryView}
      />
    ),
  };
}
