import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { RefObject } from "react";
import { reportUnauthenticated } from "../../auth/client";
import { GamesError } from "../../games/client";
import { operationId } from "../../games/revision-client";
import type { Revision } from "../../games/revision-client";
import type { DraftSaveOutcome } from "../../model/registry";
import { message } from "./helpers";
import type { Client } from "./helpers";

type Game = Awaited<ReturnType<Client["audience"]>>;
export type ShareStep = "save" | "name" | "public" | "share";

/** One share, kept until it finishes so a retry repeats the same requests. */
interface Attempt {
  readonly steps: readonly ShareStep[];
  step: ShareStep;
  readonly name: string;
  readonly ids: Readonly<Record<ShareStep, string>>;
  /** The audience the member reviewed, then the one this share created. */
  game: Game;
  version: number;
  revision: Pick<Revision, "id" | "shareVersion"> | undefined;
  /** The current step was sent before, so its receipt may be out of date. */
  resent: boolean;
}

export type ShareView =
  | "loading"
  | "load-error"
  | "form"
  | "working"
  | "failed"
  | "resumed"
  | "link"
  | "private";

const changed =
  "This game changed in another tab. Check the version and who can open it, then try again.";

const failures: Record<ShareStep, string> = {
  save: "Studio could not save your edits.",
  name: "Studio could not confirm the revision.",
  public: "Studio could not confirm that the game is public.",
  share: "Studio could not confirm the link.",
};

function conflict(error: unknown) {
  return (
    error instanceof GamesError &&
    (error.code === "game_audience_changed" ||
      error.code === "game_revision_conflict")
  );
}

function definiteRejection(error: unknown) {
  return (
    error instanceof GamesError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status)
  );
}

function sameAudience(a: Game, b: Game) {
  return (
    a.visibility === b.visibility &&
    a.visibilityRevision === b.visibilityRevision
  );
}

/** The next free "v2"-style name. */
function suggestName(revisions: readonly Revision[]) {
  const names = new Set(revisions.map(({ name }) => name));
  let number = revisions.length + 1;
  while (names.has(`v${number}`)) number++;
  return `v${number}`;
}

export function useShare({
  client,
  gameId,
  open,
  blocked,
  latestVersion,
  dirty,
  conflicted,
  save,
  recover,
  onVersionConflict,
  onReviewConflict,
  onRevisions,
  onClose,
}: {
  client: Client;
  gameId: string | undefined;
  open: boolean;
  /** Something must happen before this game can be shared. */
  blocked: boolean;
  /** The last saved version, including one this tab saved a moment ago. */
  latestVersion: RefObject<number>;
  dirty: boolean;
  conflicted: boolean;
  save: (onReview: (gone: boolean) => void) => Promise<DraftSaveOutcome>;
  /** Handles a game archived or deleted elsewhere. */
  recover: (error: unknown) => boolean;
  onVersionConflict: () => void;
  onReviewConflict: () => void;
  onRevisions: (revisions: Revision[]) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<ShareView>("loading");
  // Unknown after a failure that may have changed who can open the game.
  const [game, setGame] = useState<Game>();
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [linked, setLinked] = useState<Revision>();
  const [progress, setProgress] = useState<{
    steps: readonly ShareStep[];
    step: ShareStep;
    name: string;
  }>();
  const attempt = useRef<Attempt | null>(null);
  const beforePrivate = useRef<{ view: ShareView; error: string }>({
    view: "form",
    error: "",
  });
  // Repeating a lost request keeps its ID until the state it applies to moves on.
  const writes = useRef(new Map<string, string>());
  const lifetime = useRef(new AbortController());
  const turn = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      attempt.current = null;
    };
  }, [gameId]);

  function writeId(key: string) {
    const id = writes.current.get(key) ?? operationId();
    writes.current.set(key, id);
    return id;
  }

  /** True when the dialog now explains an archived or deleted game. */
  function lost(err: unknown) {
    if (err instanceof GamesError && err.status === 401)
      reportUnauthenticated();
    if (!recover(err)) return false;
    attempt.current = null;
    setView("loading");
    return true;
  }

  function showLink(revision: Revision) {
    setLinked(revision);
    setView("link");
  }

  function show(kind: "working" | "failed" | "resumed", current: Attempt) {
    setProgress({
      steps: current.steps,
      step: current.step,
      name: current.name,
    });
    setView(kind);
  }

  async function read(id: string, signal: AbortSignal) {
    const [current, rows] = await Promise.all([
      client.audience(id, signal),
      client.list(id, signal),
    ]);
    signal.throwIfAborted();
    if (current.archivedAt !== null)
      throw new GamesError(
        "game_archived",
        "This saved game is archived.",
        409,
      );
    setGame(current);
    setRevisions(rows);
    onRevisions(rows);
    return { current, rows };
  }

  /** Whether an unfinished share can still continue from what was read. */
  function continues(pending: Attempt, current: Game) {
    if (sameAudience(pending.game, current)) return true;
    // A publish whose response was lost may be the change that is showing.
    return (
      pending.step === "public" &&
      current.visibility === "public" &&
      current.visibilityRevision === pending.game.visibilityRevision + 1
    );
  }

  async function load(
    signal: AbortSignal,
    {
      notice = "",
      keepName = false,
      link,
    }: { notice?: string; keepName?: boolean; link?: string } = {},
  ) {
    if (!gameId) return;
    const started = ++turn.current;
    const stale = () => signal.aborted || started !== turn.current;
    setView("loading");
    setError("");
    let state;
    try {
      state = await read(gameId, signal);
      if (stale()) return;
    } catch (err) {
      if (stale() || lost(err)) return;
      setView("load-error");
      return;
    }
    const { current, rows } = state;
    let text = notice;
    const pending = attempt.current;
    if (pending) {
      const row = rows.find(({ id }) => id === pending.revision?.id);
      if (pending.step === "share" && row?.shared && row.showOwner) {
        attempt.current = null;
        showLink(row);
        return;
      }
      // Later edits belong to a new share, not to the version named earlier.
      const outdated =
        pending.step === "name" &&
        (dirty || pending.version !== latestVersion.current);
      if (!outdated && continues(pending, current)) {
        show("resumed", pending);
        return;
      }
      attempt.current = null;
      if (!outdated) text = changed;
    }
    setError(text);
    if (!keepName) setName(suggestName(rows));
    const matching = rows.filter(
      ({ version }) => version === latestVersion.current,
    );
    const target = link
      ? rows.find((row) => row.id === link && row.shared)
      : dirty || conflicted
        ? undefined
        : matching.find(({ shared }) => shared);
    if (target && !text) showLink(target);
    else setView("form");
  }

  const onOpen = useEffectEvent((signal: AbortSignal) => {
    void load(signal);
  });
  useEffect(() => {
    if (!open || blocked || !gameId) return;
    const controller = new AbortController();
    onOpen(controller.signal);
    return () => {
      controller.abort();
      setView("loading");
    };
  }, [open, blocked, gameId]);

  async function run() {
    const current = attempt.current;
    if (!current || !gameId) return;
    const { signal } = lifetime.current;
    turn.current += 1;
    const next = (step: ShareStep) => {
      current.step = step;
      current.resent = false;
      show("working", current);
    };
    const after = (step: ShareStep) =>
      current.steps[current.steps.indexOf(step) + 1] ?? "share";
    setError("");
    show("working", current);
    try {
      if (current.step === "save") {
        let review: boolean | undefined;
        const outcome = await save((gone) => {
          review = gone;
        });
        if (signal.aborted) return;
        if (outcome === "review") {
          attempt.current = null;
          setView("loading");
          if (!review) onReviewConflict();
          return;
        }
        if (outcome === "failed") {
          setError(failures.save);
          show("failed", current);
          return;
        }
        current.version = latestVersion.current;
        next("name");
      }
      if (current.step === "name") {
        const id = await client.name(
          gameId,
          current.version,
          current.name,
          current.ids.name,
        );
        signal.throwIfAborted();
        current.revision = { id, shareVersion: 0 };
        next(after("name"));
      }
      if (current.step === "public") {
        const receipt = await client.setVisibility(
          current.game,
          "public",
          current.ids.public,
        );
        signal.throwIfAborted();
        current.game = { ...current.game, ...receipt };
        setGame(current.game);
        next("share");
      }
      const { revision } = current;
      if (!revision) throw new Error("Invalid share.");
      await client.share(
        gameId,
        revision,
        current.game.visibilityRevision,
        { shared: true, showOwner: true },
        current.ids.share,
      );
      signal.throwIfAborted();
      // A repeated request returns its first receipt, which another tab may
      // have overtaken, so only what the server says now makes this a link.
      let row: Revision | undefined;
      try {
        const state = await read(gameId, signal);
        row = state.rows.find(({ id }) => id === revision.id);
      } catch (err) {
        if (signal.aborted || lost(err)) return;
        if (current.resent) throw err;
        row = {
          ...revision,
          name: current.name,
          version: current.version,
          createdAt: 0,
          shareVersion: revision.shareVersion + 1,
          shared: true,
          showOwner: true,
        };
      }
      attempt.current = null;
      if (row?.shared) showLink(row);
      else await load(signal, { notice: changed });
    } catch (err) {
      if (signal.aborted || lost(err)) return;
      if (conflict(err)) {
        // Only a version this tab still holds means the draft itself is stale.
        if (
          current.step === "name" &&
          current.version === latestVersion.current
        )
          onVersionConflict();
        attempt.current = null;
        await load(signal, { notice: changed });
        return;
      }
      if (definiteRejection(err)) {
        attempt.current = null;
        await load(signal, {
          notice: message(err),
          keepName: current.step === "name",
        });
        return;
      }
      current.resent = true;
      if (current.step === "public") {
        const now = await client.audience(gameId, signal).catch(() => null);
        if (signal.aborted) return;
        setGame(now ?? undefined);
      }
      setError(failures[current.step]);
      show("failed", current);
    }
  }

  /** Shares the current version under `name`, or an existing revision. */
  function submit(existing?: Revision) {
    if (!game) return;
    if (existing?.shared) {
      setError("");
      showLink(existing);
      return;
    }
    const steps: ShareStep[] = [
      ...(existing
        ? []
        : dirty || conflicted
          ? (["save", "name"] as const)
          : (["name"] as const)),
      ...(game.visibility === "public" ? [] : (["public"] as const)),
      "share",
    ];
    attempt.current = {
      steps,
      step: steps[0] ?? "share",
      name: existing?.name ?? name.trim(),
      ids: {
        save: "",
        name: operationId(),
        public: operationId(),
        share: operationId(),
      },
      game,
      version: existing?.version ?? latestVersion.current,
      revision: existing,
      resent: false,
    };
    void run();
  }

  /** Runs one change from the finished dialog, then shows what is true now. */
  async function change(
    work: (id: string, write: (key: string) => string) => Promise<unknown>,
    after: (signal: AbortSignal) => Promise<void> | void,
    failure: string,
  ) {
    if (!gameId || busy) return;
    const { signal } = lifetime.current;
    let sent = "";
    setBusy(true);
    setError("");
    try {
      await work(gameId, (key) => writeId((sent = key)));
      signal.throwIfAborted();
      writes.current.delete(sent);
      await after(signal);
    } catch (err) {
      if (signal.aborted || lost(err)) return;
      if (conflict(err) || definiteRejection(err)) {
        writes.current.delete(sent);
        attempt.current = null;
        await load(signal, { notice: conflict(err) ? changed : message(err) });
      } else setError(failure);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function reshare(revision: Revision, shared: boolean) {
    if (!game) return;
    void change(
      (id, write) =>
        client.share(
          id,
          revision,
          game.visibilityRevision,
          shared ? { shared, showOwner: true } : { shared },
          write(
            `${shared ? "show" : "stop"}:${revision.id}:${revision.shareVersion}`,
          ),
        ),
      (signal) => load(signal, shared ? { link: revision.id } : {}),
      shared
        ? "Studio could not confirm that the link shows your names. Try again."
        : "Studio could not confirm that sharing stopped. Try again.",
    );
  }

  function makePrivate() {
    void change(
      async (id, write) => {
        const { signal } = lifetime.current;
        const current = game ?? (await client.audience(id, signal));
        if (current.visibility === "private") return;
        await client.setVisibility(
          current,
          "private",
          write(`private:${current.visibilityRevision}`),
        );
        // A repeated request returns its first receipt, which another tab may
        // have overtaken, so only what the server says now confirms this.
        const now = await client.audience(id, signal);
        if (now.visibility !== "private")
          throw new GamesError("game_audience_changed", changed, 409);
      },
      () => {
        attempt.current = null;
        setGame(undefined);
        onClose();
      },
      "Studio could not confirm that the game is private. Try again.",
    );
  }

  return {
    view,
    game,
    revisions,
    error,
    busy,
    name,
    setName,
    linked,
    progress,
    submit,
    retry: () => void run(),
    reload: () => void load(lifetime.current.signal),
    chooseVersion: () => {
      setError("");
      setView("form");
    },
    stopSharing: (revision: Revision) => reshare(revision, false),
    showNames: (revision: Revision) => reshare(revision, true),
    askPrivate: () => {
      beforePrivate.current = { view, error };
      setError("");
      setView("private");
    },
    cancelPrivate: () => {
      setError(beforePrivate.current.error);
      setView(beforePrivate.current.view);
    },
    makePrivate,
  };
}

export type Share = ReturnType<typeof useShare>;
