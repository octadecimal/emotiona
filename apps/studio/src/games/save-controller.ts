import { validGameId, decodeSwaps } from "../targets/service";
import type { RunSpec } from "../targets/service";
import {
  GamesError,
  isGameArchivedError,
  isGameNotFoundError,
  isSessionFailure,
  listRuns,
  REEL_MODEL,
  SYMBOL_MODEL,
  validateAppend,
} from "./client";
import type {
  AppendRun,
  Audience,
  Change,
  DeleteReceipt,
  DuplicateReceipt,
  GamesClient,
  LifecycleReceipt,
  Mutation,
  OwnerGame,
  PreparedMutation,
  Receipt,
  ReplaceSwaps,
  Selection,
  Visibility,
} from "./client";
import {
  FIXED_MODEL,
  createFixedDraft,
  decodeFixedDraft,
  encodeFixedDraft,
} from "./fixed-draft";
import type { FixedDraft } from "./fixed-draft";
import { decodeSavedSymbolDraft, encodeSavedSymbolDraft } from "./symbol-draft";
import type { SavedSymbolDraft } from "./symbol-draft";
import { decodeSavedReelDraft, encodeSavedReelDraft } from "./reel-draft";
import type { SavedReelDraft } from "./reel-draft";

const MAX_CHANGES = 256;
const MAX_RUN_CHANGES = 16;

type SaveIssue =
  | { readonly kind: "content-conflict"; readonly message: string }
  | {
      readonly kind: "audience-review";
      readonly message: string;
      readonly intended: Visibility;
      readonly current: Audience;
      readonly action: "run" | "sharing";
    }
  | {
      readonly kind: "not-saved";
      readonly message: string;
      readonly retryAt: number;
    }
  | { readonly kind: "queue-full"; readonly message: string }
  | { readonly kind: "archived"; readonly message: string };

type DraftStatus = "ready" | "corrupt" | "unsupported";
type SaveStatus = "Saving" | "Saved" | "Not saved";

export type GameSaveSnapshot =
  | {
      readonly phase: "welcome" | "signed-out";
      readonly loadFailure: string | null;
    }
  | { readonly phase: "loading"; readonly previousGame: OwnerGame | null }
  | {
      readonly phase: "locked";
      readonly hasPendingWork: true;
      readonly loadFailure: string | null;
    }
  | {
      readonly phase: "open";
      readonly epoch: number;
      readonly game: OwnerGame;
      readonly draft: FixedDraft | null;
      readonly symbolDraft: SavedSymbolDraft | null;
      readonly reelDraft: SavedReelDraft | null;
      readonly reelDraftStatus: DraftStatus;
      readonly reelsSupported: boolean;
      readonly symbolsSupported: boolean;
      readonly symbolDraftStatus: DraftStatus;
      readonly selection: Pick<
        OwnerGame["working"],
        "activeModel" | "view" | "selectedRunId"
      >;
      readonly draftStatus: DraftStatus;
      readonly editable: boolean;
      readonly loadFailure: string | null;
      readonly recoveryFailure: string | null;
      readonly recovering: boolean;
      readonly recoveryPending: boolean;
      readonly pendingCount: number;
      readonly dirty: boolean;
      readonly hasDraftEdits: boolean;
      readonly saveStatus: SaveStatus;
      readonly issue: SaveIssue | null;
      readonly contentIssue: SaveIssue | null;
      readonly visibilityIssue: SaveIssue | null;
      readonly pendingVisibility: Visibility | null;
    };

interface Options {
  readonly initialSpec: RunSpec;
  readonly debounceMs?: number;
  readonly maxWaitMs?: number;
  readonly id?: () => string;
  readonly now?: () => number;
}

interface Session {
  readonly account: string;
  readonly context: string;
}
type Opening = { retryAt?: number } & (
  | { readonly type: "open"; readonly account: string; readonly gameId: string }
  | {
      readonly type: "create";
      readonly account: string;
      readonly title: string;
      readonly visibility: Visibility;
      readonly operationId: string;
      prepared?: PreparedMutation;
      context?: string;
      receipt?: Receipt;
    }
);

interface Pending {
  readonly change: Change;
  audience: Audience | null;
  attempt: PreparedMutation | null;
}
interface Sharing {
  readonly desired: Visibility;
  readonly expected: Audience;
  readonly after: Pending | undefined;
  attempt: PreparedMutation | null;
}
interface Recovery {
  readonly prepared: PreparedMutation;
  receipt: Receipt | null;
  retryAt: number;
}
interface Workspace {
  readonly game: OwnerGame;
  readonly epoch: number;
  readonly session: Session;
  readonly draft: FixedDraft | null;
  readonly draftStatus: DraftStatus;
  readonly symbolDraft: SavedSymbolDraft | null;
  readonly symbolDraftStatus: DraftStatus;
  readonly symbolsSupported: boolean;
  readonly reelDraft: SavedReelDraft | null;
  readonly reelDraftStatus: DraftStatus;
  readonly reelsSupported: boolean;
  readonly pending: Pending[];
  readonly verifiedRuns: Map<
    string,
    typeof FIXED_MODEL | typeof SYMBOL_MODEL | typeof REEL_MODEL
  >;
  readonly contentIssue: SaveIssue | null;
  readonly visibilityIssue: SaveIssue | null;
  readonly recoveryFailure: string | null;
  readonly sharing: Sharing | null;
  readonly recovery: Recovery | null;
  readonly recovering: boolean;
  readonly firstDraftAt: number | null;
  readonly draftDueAt: number;
  readonly force: boolean;
}

type RunChange = AppendRun | ReplaceSwaps;
function isRunChange(change: Change): change is RunChange {
  return change.type === "appendRun" || change.type === "replaceSwaps";
}

function freeze<T>(value: T): T {
  if (
    typeof value === "object" &&
    value !== null &&
    !ArrayBuffer.isView(value) &&
    !Object.isFrozen(value)
  ) {
    for (const nested of Object.values(value) as unknown[]) freeze(nested);
    Object.freeze(value);
  }
  return value;
}

function message(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The saved-game request failed.";
}

function audience(game: OwnerGame): Audience {
  return {
    visibility: game.visibility,
    visibilityRevision: game.visibilityRevision,
  };
}

function equalAudience(left: Audience, right: Audience): boolean {
  return (
    left.visibilityRevision === right.visibilityRevision &&
    left.visibility === right.visibility
  );
}

function supportsModel(workspace: Workspace, model: string): boolean {
  switch (model) {
    case FIXED_MODEL:
      return true;
    case SYMBOL_MODEL:
      return workspace.symbolsSupported;
    case REEL_MODEL:
      return workspace.reelsSupported;
    default:
      return false;
  }
}

function isArchived(workspace: Workspace): boolean {
  return (
    workspace.game.archivedAt !== null ||
    workspace.contentIssue?.kind === "archived" ||
    workspace.visibilityIssue?.kind === "archived"
  );
}

function isEditable(workspace: Workspace): boolean {
  const { activeModel, view } = optimisticSelection(workspace);
  return (
    !isArchived(workspace) &&
    supportsModel(workspace, activeModel) &&
    (view === "targets" || view === "run")
  );
}

function activeDraftStatus(workspace: Workspace, model: string): DraftStatus {
  switch (model) {
    case FIXED_MODEL:
      return workspace.draftStatus;
    case SYMBOL_MODEL:
      return workspace.symbolDraftStatus;
    case REEL_MODEL:
      return workspace.reelDraftStatus;
    default:
      return "unsupported";
  }
}

function decodePersistedDrafts(
  game: OwnerGame,
  initialDraft: FixedDraft,
): Pick<
  Workspace,
  | "draft"
  | "draftStatus"
  | "symbolDraft"
  | "symbolDraftStatus"
  | "reelDraft"
  | "reelDraftStatus"
> {
  const raw = Object.hasOwn(game.working.drafts, FIXED_MODEL)
    ? game.working.drafts[FIXED_MODEL]
    : undefined;
  const decoded =
    raw === undefined
      ? { status: "ready" as const, draft: initialDraft }
      : decodeFixedDraft(raw);
  const symbols = game.working.drafts[SYMBOL_MODEL];
  const symbolDraft =
    symbols === undefined ? null : decodeSavedSymbolDraft(symbols);
  const reels = game.working.drafts[REEL_MODEL];
  const reelDraft = reels === undefined ? null : decodeSavedReelDraft(reels);
  return {
    draft: decoded.status === "ready" ? freeze(decoded.draft) : null,
    draftStatus: decoded.status,
    symbolDraft:
      symbolDraft?.status === "ready" ? freeze(symbolDraft.draft) : null,
    symbolDraftStatus: symbolDraft?.status ?? "ready",
    reelDraft: reelDraft?.status === "ready" ? freeze(reelDraft.draft) : null,
    reelDraftStatus: reelDraft?.status ?? "ready",
  };
}

function dirty(workspace: Workspace): boolean {
  return (
    workspace.pending.length > 0 ||
    workspace.sharing !== null ||
    workspace.recovery !== null
  );
}

function hasDraftEdits(workspace: Workspace): boolean {
  return workspace.pending.some((item) => item.change.type === "saveDraft");
}

const conflict: SaveIssue = {
  kind: "content-conflict",
  message:
    "This game changed elsewhere. Save as private copy or reload the latest version.",
};
const queueFull: SaveIssue = {
  kind: "queue-full",
  message:
    "The pending changes reached the recovery limit. Save them before adding more.",
};
const archivedIssue: SaveIssue = {
  kind: "archived",
  message:
    "This game is archived and read-only. Restore it before making changes.",
};

function audienceReview(
  intended: Visibility,
  current: Audience,
  action: "run" | "sharing",
): SaveIssue {
  return {
    kind: "audience-review",
    intended,
    current,
    action,
    message:
      "The game’s visibility changed. Review the current audience before continuing.",
  };
}

function owner(
  game: Awaited<ReturnType<GamesClient["detail"]>>,
  account: string,
): OwnerGame {
  if (game.access !== "owner" || game.owner !== account) {
    throw new GamesError(
      "game_not_owned",
      "This game is unavailable for editing.",
      404,
    );
  }
  return game;
}

class OpenSuperseded extends Error {}

/** An in-memory owner workspace with a single mutation stream and explicit recovery. */
export class SaveController {
  private readonly options;
  private readonly listeners = new Set<() => void>();
  private snapshot: GameSaveSnapshot = { phase: "welcome", loadFailure: null };
  private workspace: Workspace | null = null;
  private session: Session | null = null;
  private opening: Opening | null = null;
  private loadAbort: AbortController | null = null;
  private loadFailure: string | null = null;
  private locked = false;
  private sessionOnlyWork = false;
  private hidden = false;
  private autosavePaused = false;
  private explicitFlushDepth = 0;
  private signedOut = false;
  private epoch = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private drainFlight: {
    readonly epoch: number;
    readonly result: Promise<void>;
  } | null = null;
  private sendFlight: Promise<unknown> | null = null;

  constructor(
    private readonly client: GamesClient,
    options: Options,
  ) {
    this.options = {
      initialDraft: freeze(createFixedDraft(options.initialSpec)),
      debounceMs: options.debounceMs ?? 350,
      maxWaitMs: options.maxWaitMs ?? 1500,
      id: options.id ?? (() => crypto.randomUUID()),
      now: options.now ?? Date.now,
    };
  }

  readonly getSnapshot = (): GameSaveSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish() {
    const work = this.workspace;
    if (this.locked) {
      this.snapshot = {
        phase: "locked",
        hasPendingWork: true,
        loadFailure: this.loadFailure,
      };
    } else if (this.signedOut) {
      this.snapshot = { phase: "signed-out", loadFailure: this.loadFailure };
    } else if (this.loadAbort) {
      this.snapshot = { phase: "loading", previousGame: work?.game ?? null };
    } else if (work) {
      const issue = work.contentIssue ?? work.visibilityIssue;
      const unsaved = dirty(work);
      const selection = optimisticSelection(work);
      this.snapshot = {
        phase: "open",
        epoch: work.epoch,
        game: work.game,
        draft: work.draft,
        draftStatus: work.draftStatus,
        symbolDraft: work.symbolDraft,
        symbolDraftStatus: work.symbolDraftStatus,
        symbolsSupported: work.symbolsSupported,
        reelDraft: work.reelDraft,
        reelDraftStatus: work.reelsSupported
          ? work.reelDraftStatus
          : "unsupported",
        reelsSupported: work.reelsSupported,
        selection,
        editable:
          isEditable(work) &&
          (selection.view === "run" ||
            activeDraftStatus(work, selection.activeModel) === "ready") &&
          !work.recovering &&
          work.recovery === null,
        loadFailure: this.loadFailure,
        recoveryFailure: work.recoveryFailure,
        recovering: work.recovering,
        recoveryPending: work.recovery !== null,
        pendingCount: work.pending.length,
        dirty: unsaved,
        hasDraftEdits: hasDraftEdits(work),
        issue,
        contentIssue: work.contentIssue,
        visibilityIssue: work.visibilityIssue,
        saveStatus:
          issue &&
          issue.kind !== "queue-full" &&
          (issue.kind !== "archived" || unsaved)
            ? "Not saved"
            : unsaved
              ? "Saving"
              : "Saved",
        pendingVisibility: work.sharing?.desired ?? null,
      };
    } else {
      this.snapshot = { phase: "welcome", loadFailure: this.loadFailure };
    }
    Object.freeze(this.snapshot);
    for (const listener of this.listeners) listener();
  }

  private update(fields: Partial<Workspace>) {
    if (this.workspace) this.workspace = { ...this.workspace, ...fields };
  }

  private cancelTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private newAttempt() {
    this.loadAbort?.abort();
    this.cancelTimer();
    this.epoch += 1;
    return this.epoch;
  }

  private install(session: Session, game: OwnerGame, epoch: number) {
    const reelsSupported = this.client.supportsReels(session.context);
    this.workspace = {
      session,
      game: freeze(game),
      epoch,
      ...decodePersistedDrafts(game, this.options.initialDraft),
      symbolsSupported: this.client.supportsSymbols(session.context),
      reelsSupported,
      pending: [],
      verifiedRuns: new Map(),
      contentIssue: game.archivedAt !== null ? archivedIssue : null,
      visibilityIssue: null,
      recoveryFailure: null,
      sharing: null,
      recovery: null,
      recovering: false,
      firstDraftAt: null,
      draftDueAt: 0,
      force: false,
    };
  }

  async open(
    account: string,
    gameId: string,
    discard = false,
  ): Promise<boolean> {
    if (!validGameId(gameId)) return false;
    return this.startOpening({ type: "open", account, gameId }, discard);
  }

  async create(
    account: string,
    title: string,
    visibility: Visibility = "public",
    discard = false,
  ): Promise<boolean> {
    return this.startOpening(
      {
        type: "create",
        account,
        title,
        visibility,
        operationId: this.options.id(),
      },
      discard,
    );
  }

  async retryOpen(): Promise<boolean> {
    return this.opening && (this.opening.retryAt ?? 0) <= this.options.now()
      ? this.startOpening(this.opening, false)
      : false;
  }

  private async runRequest<T>(
    request: () => Promise<T>,
    current: () => boolean,
  ): Promise<T> {
    while (this.sendFlight) {
      await this.sendFlight.catch(() => {});
      if (!current()) throw new OpenSuperseded();
    }
    if (!current()) throw new OpenSuperseded();
    const flight = request();
    this.sendFlight = flight;
    try {
      return await flight;
    } finally {
      if (this.sendFlight === flight) this.sendFlight = null;
    }
  }

  private transmit(
    prepared: PreparedMutation,
    current: () => boolean,
  ): Promise<Receipt> {
    return this.runRequest(() => this.client.send(prepared), current);
  }

  private async startOpening(
    input: Opening,
    discard: boolean,
  ): Promise<boolean> {
    if (this.locked) return false;
    if (this.session && input.account !== this.session.account) this.clear();
    const oldEpoch = this.epoch;
    if (
      this.workspace &&
      dirty(this.workspace) &&
      !discard &&
      !(await this.flush())
    )
      return false;
    if (this.epoch !== oldEpoch || this.locked) return false;
    const epoch = this.newAttempt();
    const abort = new AbortController();
    this.loadAbort = abort;
    this.opening = input;
    this.loadFailure = null;
    this.signedOut = false;
    this.publish();
    try {
      const context =
        this.session?.context ??
        (await this.client.connect(input.account, abort.signal));
      if (epoch !== this.epoch) return false;
      const session = { account: input.account, context };
      this.session = session;
      let gameId: string;
      if (input.type === "create") {
        if (input.context !== undefined && input.context !== context) {
          throw new GamesError(
            "account_context_changed",
            "Sign in to the opening account.",
            409,
          );
        }
        input.context = context;
        input.prepared ??= this.client.prepare(context, {
          type: "create",
          operationId: input.operationId,
          title: input.title,
          visibility: input.visibility,
        });
        input.receipt ??= await this.transmit(
          input.prepared,
          () => epoch === this.epoch,
        );
        gameId = input.receipt.gameId;
      } else {
        gameId = input.gameId;
      }
      if (epoch !== this.epoch) return false;
      const game = owner(
        await this.client.detail(context, gameId, "open", abort.signal),
        input.account,
      );
      if (epoch !== this.epoch) return false;
      this.install(session, game, epoch);
      this.opening = null;
      return true;
    } catch (error) {
      if (epoch !== this.epoch) return false;
      if (isSessionFailure(error)) {
        this.lock();
        return false;
      }
      // The previous view is still usable with a fresh epoch after a failed switch.
      this.update({ epoch });
      input.retryAt = this.failed(error).retryAt;
      this.loadFailure = message(error);
      return false;
    } finally {
      if (epoch === this.epoch) {
        this.loadAbort = null;
        this.publish();
      }
    }
  }

  private editable(): Workspace | null {
    const work = this.workspace;
    return work &&
      !this.locked &&
      !this.loadAbort &&
      isEditable(work) &&
      work.recovery === null &&
      !work.recovering
      ? work
      : null;
  }

  updateDraft(draft: FixedDraft): boolean {
    if (this.editable()?.draftStatus !== "ready") return false;
    try {
      const encoded = freeze(encodeFixedDraft(draft));
      const decoded = decodeFixedDraft(encoded);
      if (decoded.status !== "ready") return false;
      return this.enqueue(
        { type: "saveDraft", model: FIXED_MODEL, draft: encoded },
        { draft: freeze(decoded.draft) },
      );
    } catch {
      return false;
    }
  }

  updateSymbolDraft(draft: SavedSymbolDraft): boolean {
    const work = this.editable();
    if (!work?.symbolsSupported || work.symbolDraftStatus !== "ready")
      return false;
    try {
      const encoded = freeze(encodeSavedSymbolDraft(draft));
      return this.enqueue(
        { type: "saveDraft", model: SYMBOL_MODEL, draft: encoded },
        { symbolDraft: freeze(draft) },
      );
    } catch {
      return false;
    }
  }

  updateReelDraft(draft: SavedReelDraft): boolean {
    const work = this.editable();
    if (!work?.reelsSupported || work.reelDraftStatus !== "ready") return false;
    try {
      const encoded = freeze(encodeSavedReelDraft(draft));
      return this.enqueue(
        {
          type: "saveDraft",
          model: REEL_MODEL,
          draft: encoded,
        },
        { reelDraft: freeze(draft) },
      );
    } catch {
      return false;
    }
  }

  select(selection: Selection): boolean {
    if (
      (selection.view !== "targets" && selection.view !== "run") ||
      (selection.selectedRunId === null
        ? selection.view === "run"
        : !validGameId(selection.selectedRunId))
    )
      return false;
    const work = this.editable();
    if (!work || !supportsModel(work, selection.activeModel)) return false;
    const selectedRunId =
      selection.selectedRunId ?? optimisticSelection(work).selectedRunId;
    return this.enqueue({
      type: "setSelection",
      activeModel: selection.activeModel,
      view: selection.view,
      selectedRunId,
    });
  }

  appendRun(input: AppendRun): boolean {
    const work = this.editable();
    const model = "model" in input ? input.model : FIXED_MODEL;
    if (
      !work ||
      !supportsModel(work, model) ||
      work.verifiedRuns.has(input.runId) ||
      ("sourceRunId" in input &&
        input.sourceRunId !== undefined &&
        work.verifiedRuns.get(input.sourceRunId) !== model)
    )
      return false;
    try {
      return this.enqueue(validateAppend(input, work.game.gameId));
    } catch {
      return false;
    }
  }

  replaceSwaps(input: ReplaceSwaps): boolean {
    const work = this.editable();
    const model = input.model ?? FIXED_MODEL;
    if (
      work?.verifiedRuns.get(input.runId) !== model ||
      !supportsModel(work, model)
    )
      return false;
    try {
      return this.enqueue({
        type: "replaceSwaps",
        runId: input.runId,
        swaps: decodeSwaps(input.swaps),
        ...(input.model ? { model: input.model } : {}),
      });
    } catch {
      return false;
    }
  }

  async readRuns(signal: AbortSignal) {
    const work = this.workspace;
    if (!work || this.locked || this.loadAbort) return null;
    try {
      const runs = await listRuns(
        this.client,
        work.session.context,
        work.game.gameId,
        work.game.contentRevision,
        signal,
      );
      return !signal.aborted && this.isCurrent(work.epoch) ? runs : null;
    } catch (error) {
      if (signal.aborted || !this.isCurrent(work.epoch)) return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      throw error;
    }
  }

  /** Only a verified run from the current open may become an edit or variant source. */
  async readRun(
    runId: string,
    signal?: AbortSignal,
  ): Promise<Awaited<ReturnType<GamesClient["run"]>> | null> {
    const work = this.workspace;
    if (!work || this.locked || this.loadAbort || !validGameId(runId))
      return null;
    try {
      const run = await this.client.run(
        work.session.context,
        work.game.gameId,
        runId,
        work.game.contentRevision,
        signal,
      );
      const current = this.workspace;
      if (
        signal?.aborted ||
        !this.isCurrent(work.epoch) ||
        current?.game.contentRevision !== run.revision
      )
        return null;
      if (run.availability === "available")
        current.verifiedRuns.set(runId, run.model ?? FIXED_MODEL);
      return freeze(run);
    } catch (error) {
      if (signal?.aborted || !this.isCurrent(work.epoch)) return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      throw error;
    }
  }

  private enqueue(
    change: Change,
    drafts?: Pick<Partial<Workspace>, "draft" | "symbolDraft" | "reelDraft">,
  ): boolean {
    const work = this.editable();
    if (!work) return false;
    const last = work.pending.at(-1);
    // A draft can supersede only its unsent predecessor in the same position.
    const supersede =
      change.type === "saveDraft" &&
      last?.change.type === "saveDraft" &&
      change.model === last.change.model &&
      last.attempt === null &&
      work.sharing?.after !== last;
    const pending = supersede ? work.pending.slice(0, -1) : [...work.pending];
    if (
      pending.length >= MAX_CHANGES ||
      (isRunChange(change) &&
        pending.filter((item) => isRunChange(item.change)).length >=
          MAX_RUN_CHANGES)
    ) {
      if (!work.contentIssue) this.update({ contentIssue: queueFull });
      this.publish();
      return false;
    }
    pending.push({
      change: freeze(change),
      audience: isRunChange(change) ? audience(work.game) : null,
      attempt: null,
    });
    const draftSince =
      change.type === "saveDraft"
        ? (work.firstDraftAt ?? this.options.now())
        : null;
    if (change.type === "appendRun")
      work.verifiedRuns.set(
        change.runId,
        "model" in change ? change.model : FIXED_MODEL,
      );
    this.update({
      pending,
      ...drafts,
      firstDraftAt: draftSince,
      draftDueAt:
        draftSince === null
          ? 0
          : Math.min(
              this.options.now() + this.options.debounceMs,
              draftSince + this.options.maxWaitMs,
            ),
      force: work.force || change.type !== "saveDraft",
    });
    this.publish();
    if (change.type === "saveDraft") this.schedule();
    else if (!this.hidden) void this.drain(work.epoch);
    return true;
  }

  setVisibility(desired: Visibility): boolean {
    const work = this.workspace;
    if (
      !work ||
      this.locked ||
      this.loadAbort ||
      isArchived(work) ||
      work.sharing ||
      work.recovering ||
      work.recovery ||
      (desired !== "public" && desired !== "private")
    )
      return false;
    if (work.game.visibility === desired) {
      this.update({ visibilityIssue: null });
      this.publish();
      return true;
    }
    if (
      desired === "public" &&
      (work.contentIssue?.kind === "content-conflict" || !isEditable(work))
    ) {
      return false;
    }
    this.update({
      sharing: {
        desired,
        expected: audience(work.game),
        after: work.pending.at(-1),
        attempt: null,
      },
      visibilityIssue: null,
      force: true,
    });
    this.publish();
    void this.drain(work.epoch);
    return true;
  }

  /** Confirm the current audience before releasing queued result writes. */
  reviewAudience(current: Audience): boolean {
    const work = this.workspace;
    if (
      !work ||
      this.locked ||
      this.loadAbort ||
      work.contentIssue?.kind !== "audience-review" ||
      !equalAudience(current, audience(work.game))
    )
      return false;
    const pending = work.pending.map((item) =>
      item.audience
        ? { ...item, audience: { ...current }, attempt: null }
        : item,
    );
    const after =
      work.sharing?.after && pending[work.pending.indexOf(work.sharing.after)];
    const sharing = work.sharing ? { ...work.sharing, after } : null;
    this.update({ pending, sharing, contentIssue: null, force: true });
    this.publish();
    void this.drain(work.epoch);
    return true;
  }

  private isCurrent(epoch: number) {
    return (
      this.epoch === epoch &&
      this.workspace?.epoch === epoch &&
      !this.locked &&
      !this.loadAbort
    );
  }

  private schedule() {
    this.cancelTimer();
    if (this.hidden || this.autosavePaused) return;
    const work = this.workspace;
    if (
      !work ||
      !this.isCurrent(work.epoch) ||
      !this.canSendContent(work) ||
      !work.pending.length
    )
      return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.drain(work.epoch);
      },
      Math.max(0, work.draftDueAt - this.options.now()),
    );
  }

  /** Pause background autosave timers while archive or delete confirmations are open. */
  setAutosavePaused(paused: boolean): void {
    if (this.autosavePaused === paused) return;
    this.autosavePaused = paused;
    if (paused) {
      this.cancelTimer();
      return;
    }
    const work = this.workspace;
    if (!work || !this.isCurrent(work.epoch) || !dirty(work)) return;
    this.schedule();
    if (!this.hidden && (work.force || work.sharing !== null)) {
      void this.drain(work.epoch);
    }
  }

  private canSendContent(work: Workspace) {
    return (
      !work.recovering &&
      work.recovery === null &&
      (!work.contentIssue || work.contentIssue.kind === "queue-full")
    );
  }

  /** Flush after blur, slider release, Apply or Discard, and when leaving. */
  async flush(): Promise<boolean> {
    const work = this.workspace;
    if (!work) return !this.locked && !this.loadAbort;
    if (!this.isCurrent(work.epoch)) return false;
    this.cancelTimer();
    this.update({ force: true });
    this.explicitFlushDepth += 1;
    try {
      await this.drain(work.epoch);
    } finally {
      this.explicitFlushDepth -= 1;
    }
    return (
      this.isCurrent(work.epoch) &&
      this.workspace !== null &&
      !dirty(this.workspace)
    );
  }

  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    const work = this.workspace;
    if (!work || !this.isCurrent(work.epoch) || !dirty(work)) return;
    if (hidden) {
      this.cancelTimer();
      this.update({ force: true });
      void this.drain(work.epoch);
    } else {
      void this.drain(work.epoch);
    }
  }

  async retry(): Promise<boolean> {
    const work = this.workspace;
    if (!work || !this.isCurrent(work.epoch)) return false;
    const now = this.options.now();
    const content = work.contentIssue;
    const sharing = work.visibilityIssue;
    this.update({
      contentIssue:
        content?.kind === "not-saved" && now >= content.retryAt
          ? null
          : content,
      visibilityIssue:
        sharing?.kind === "not-saved" && now >= sharing.retryAt
          ? null
          : sharing,
    });
    this.publish();
    return this.flush();
  }

  private drain(epoch: number): Promise<void> {
    if (this.drainFlight?.epoch === epoch) return this.drainFlight.result;
    const result = this.runDrain(epoch).finally(() => {
      if (this.drainFlight?.epoch !== epoch) return;
      this.drainFlight = null;
      if (this.isCurrent(epoch)) {
        this.update({ force: false });
        this.schedule();
        this.publish();
      }
    });
    this.drainFlight = { epoch, result };
    return result;
  }

  private async runDrain(epoch: number) {
    let sent = 0;
    while (this.isCurrent(epoch) && (!this.hidden || sent === 0)) {
      const work = this.workspace;
      if (!work) return;
      const sharing = work.sharing;
      if (
        sharing &&
        !work.visibilityIssue &&
        !work.recovering &&
        (sharing.desired === "private" ||
          !sharing.after ||
          !work.pending.includes(sharing.after))
      ) {
        sent += 1;
        await this.saveVisibility(work, sharing);
        continue;
      }
      const item = work.pending[0];
      const draftPaused =
        this.autosavePaused &&
        this.explicitFlushDepth === 0 &&
        item?.change.type === "saveDraft";
      if (
        !item ||
        !this.canSendContent(work) ||
        draftPaused ||
        (!work.force && this.options.now() < work.draftDueAt)
      )
        return;
      if (
        item.audience &&
        !item.attempt &&
        !equalAudience(item.audience, audience(work.game))
      ) {
        this.update({
          contentIssue: audienceReview(
            item.audience.visibility,
            audience(work.game),
            "run",
          ),
        });
        return;
      }
      sent += 1;
      await this.saveChange(work, item);
    }
  }

  private applyAudience(game: OwnerGame, next: Audience): OwnerGame {
    if (next.visibilityRevision < game.visibilityRevision) return game;
    if (
      next.visibilityRevision === game.visibilityRevision &&
      !equalAudience(next, game)
    ) {
      throw new GamesError(
        "invalid_response",
        "The saved-game audience response was inconsistent.",
        0,
      );
    }
    return freeze({
      ...game,
      visibility: next.visibility,
      visibilityRevision: next.visibilityRevision,
    });
  }

  private async saveChange(work: Workspace, item: Pending) {
    const { game, session, epoch } = work;
    try {
      if (!item.attempt) {
        const base = {
          gameId: game.gameId,
          operationId: this.options.id(),
          expectedContentRevision: game.contentRevision,
        };
        const operation: Mutation = isRunChange(item.change)
          ? {
              ...item.change,
              ...base,
              expectedAudience: item.audience ?? audience(game),
            }
          : { ...item.change, ...base };
        item.attempt = this.client.prepare(session.context, operation);
      }
      const received = await this.transmit(item.attempt, () =>
        this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch) || !this.workspace) return;
      if (
        received.gameId !== game.gameId ||
        received.contentRevision !== game.contentRevision + 1
      ) {
        throw new GamesError(
          "invalid_response",
          "The save receipt did not match the submitted revision.",
          0,
        );
      }
      const current = this.workspace;
      const working = applyChange(current.game.working, item.change);
      const next = this.applyAudience(current.game, received);
      this.update({
        game: freeze({
          ...next,
          working,
          contentRevision: received.contentRevision,
        }),
        pending: current.pending.slice(1),
        contentIssue: null,
        firstDraftAt:
          current.pending.length === 1 ? null : current.firstDraftAt,
      });
      this.publish();
    } catch (error) {
      if (!this.isCurrent(epoch) || !this.workspace) return;
      if (isSessionFailure(error)) {
        this.lock();
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_archived"
      ) {
        this.update({
          sharing: null,
          contentIssue: archivedIssue,
          visibilityIssue:
            this.workspace.sharing !== null
              ? archivedIssue
              : this.workspace.visibilityIssue,
        });
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_revision_conflict"
      ) {
        this.update({ contentIssue: conflict });
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_audience_changed" &&
        error.audience &&
        item.audience
      ) {
        this.rejectAudience(error, item);
      } else {
        this.update({ contentIssue: this.failed(error) });
      }
      this.publish();
    }
  }

  private rejectAudience(error: GamesError, target: Pending | Sharing) {
    const work = this.workspace;
    if (!work || !error.audience) return;
    const isRun = "change" in target;
    try {
      const refreshed = this.applyAudience(work.game, error.audience);
      if (isRun && target.audience) {
        target.attempt = null;
        this.update({
          game: refreshed,
          contentIssue: audienceReview(
            target.audience.visibility,
            audience(refreshed),
            "run",
          ),
        });
      } else if (!isRun) {
        this.update({
          game: refreshed,
          sharing: null,
          visibilityIssue: audienceReview(
            target.desired,
            audience(refreshed),
            "sharing",
          ),
        });
      }
    } catch (invalid) {
      this.update(
        isRun
          ? { contentIssue: this.failed(invalid) }
          : { visibilityIssue: this.failed(invalid) },
      );
    }
  }

  private async saveVisibility(work: Workspace, sharing: Sharing) {
    const { game, epoch, session } = work;
    try {
      if (!sharing.attempt) {
        if (!equalAudience(sharing.expected, game)) {
          this.update({
            sharing: null,
            visibilityIssue: audienceReview(
              sharing.desired,
              audience(game),
              "sharing",
            ),
          });
          this.publish();
          return;
        }
        sharing.attempt = this.client.prepare(session.context, {
          type: "setVisibility",
          gameId: game.gameId,
          operationId: this.options.id(),
          visibility: sharing.desired,
          expectedVisibilityRevision: sharing.expected.visibilityRevision,
          ...(sharing.desired === "public"
            ? { expectedContentRevision: game.contentRevision }
            : {}),
        });
      }
      const received = await this.transmit(sharing.attempt, () =>
        this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch) || !this.workspace) return;
      if (
        received.gameId !== game.gameId ||
        received.visibility !== sharing.desired ||
        received.visibilityRevision !==
          sharing.expected.visibilityRevision + 1 ||
        (sharing.desired === "public" &&
          received.contentRevision > game.contentRevision)
      ) {
        throw new GamesError(
          "invalid_response",
          "The visibility receipt did not match the submitted change.",
          0,
        );
      }
      const current = this.workspace;
      const next = this.applyAudience(current.game, received);
      this.update({
        game: next,
        sharing: null,
        visibilityIssue: null,
        contentIssue:
          received.contentRevision > current.game.contentRevision
            ? conflict
            : refreshedIssue(current.contentIssue, next),
      });
    } catch (error) {
      if (!this.isCurrent(epoch) || !this.workspace) return;
      if (isSessionFailure(error)) {
        this.lock();
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_archived"
      ) {
        this.update({
          sharing: null,
          contentIssue: archivedIssue,
          visibilityIssue: archivedIssue,
        });
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_audience_changed" &&
        error.audience
      ) {
        this.rejectAudience(error, sharing);
      } else if (
        error instanceof GamesError &&
        error.status === 409 &&
        error.code === "game_revision_conflict"
      ) {
        this.update({
          sharing: null,
          contentIssue: conflict,
          visibilityIssue: conflict,
        });
      } else {
        this.update({ visibilityIssue: this.failed(error) });
      }
    }
    this.publish();
  }

  private failed(error: unknown): Extract<SaveIssue, { kind: "not-saved" }> {
    return {
      kind: "not-saved",
      message: message(error),
      retryAt:
        this.options.now() +
        (error instanceof GamesError ? error.retryAfterMs : 0),
    };
  }

  async copyConflict(title?: string): Promise<boolean> {
    const work = this.workspace;
    if (
      !work ||
      !this.isCurrent(work.epoch) ||
      work.recovering ||
      work.contentIssue?.kind !== "content-conflict" ||
      work.pending.length === 0 ||
      (work.recovery?.retryAt ?? 0) > this.options.now()
    )
      return false;
    const { epoch, game, session } = work;
    this.update({ recovering: true, recoveryFailure: null });
    this.publish();
    try {
      const recovery = work.recovery ?? {
        receipt: null,
        retryAt: 0,
        prepared: this.client.prepare(session.context, {
          type: "copyConflict",
          gameId: game.gameId,
          operationId: this.options.id(),
          baseContentRevision: game.contentRevision,
          changes: work.pending.map((item) => item.change),
          ...(title === undefined ? {} : { title }),
        }),
      };
      this.update({ recovery });
      recovery.receipt ??= await this.transmit(recovery.prepared, () =>
        this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch)) return false;
      if (
        recovery.receipt.gameId === game.gameId ||
        recovery.receipt.visibility !== "private"
      ) {
        throw new GamesError(
          "invalid_response",
          "The recovery receipt did not identify a new private game.",
          0,
        );
      }
      const copied = owner(
        await this.client.detail(
          session.context,
          recovery.receipt.gameId,
          "open",
        ),
        session.account,
      );
      if (!this.isCurrent(epoch)) return false;
      if (
        copied.contentRevision < recovery.receipt.contentRevision ||
        copied.visibilityRevision < recovery.receipt.visibilityRevision
      ) {
        throw new GamesError(
          "invalid_response",
          "The recovered game predates its receipt.",
          0,
        );
      }
      validateRecoveryDraft(copied);
      this.install(session, copied, this.newAttempt());
      this.publish();
      return true;
    } catch (error) {
      if (this.isCurrent(epoch)) this.recoveryFailed(error);
      return false;
    }
  }

  private recoveryFailed(error: unknown) {
    if (isSessionFailure(error)) this.lock();
    else {
      if (this.workspace?.recovery)
        this.workspace.recovery.retryAt = this.failed(error).retryAt;
      this.update({ recovering: false, recoveryFailure: message(error) });
      this.publish();
    }
  }

  async reloadLatest(confirmed: boolean): Promise<boolean> {
    const work = this.workspace;
    if (
      !confirmed ||
      !work ||
      !this.isCurrent(work.epoch) ||
      work.recovering ||
      work.contentIssue?.kind !== "content-conflict"
    )
      return false;
    const { session, game, epoch } = work;
    this.update({ recovering: true, recoveryFailure: null });
    this.publish();
    try {
      const latest = owner(
        await this.client.detail(session.context, game.gameId, "detail"),
        session.account,
      );
      if (!this.isCurrent(epoch)) return false;
      validateRecoveryDraft(latest);
      this.install(session, latest, this.newAttempt());
      this.publish();
      return true;
    } catch (error) {
      if (this.isCurrent(epoch)) this.recoveryFailed(error);
      return false;
    }
  }

  async rename(
    title: string,
    operationId = this.options.id(),
  ): Promise<LifecycleReceipt | null> {
    const work = this.workspace;
    const trimmed = title.trim();
    if (
      !trimmed ||
      !work ||
      !this.isCurrent(work.epoch) ||
      work.recovering ||
      work.recovery !== null ||
      isArchived(work)
    )
      return null;
    const { epoch, game, session } = work;
    try {
      const receipt = await this.runRequest(
        () =>
          this.client.renameGame(session.context, {
            gameId: game.gameId,
            title: trimmed,
            operationId,
          }),
        () => this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch) || !this.workspace) return null;
      const current = this.workspace;
      const nextAudience = this.applyAudience(current.game, receipt);
      this.update({
        game: freeze({
          ...nextAudience,
          title: receipt.title,
          savedAt: Math.max(current.game.savedAt, receipt.savedAt),
          archivedAt: receipt.archivedAt,
        }),
      });
      this.publish();
      return receipt;
    } catch (error) {
      if (error instanceof OpenSuperseded || !this.isCurrent(epoch))
        return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      if (isGameArchivedError(error) && this.workspace) {
        this.update({
          sharing: null,
          contentIssue: archivedIssue,
          visibilityIssue:
            this.workspace.sharing !== null
              ? archivedIssue
              : this.workspace.visibilityIssue,
        });
        this.publish();
      }
      throw error;
    }
  }

  async setArchived(
    archived: boolean,
    options: { readonly operationId?: string; readonly discard?: boolean } = {},
  ): Promise<LifecycleReceipt | null> {
    const work = this.workspace;
    if (
      !work ||
      !this.isCurrent(work.epoch) ||
      work.recovering ||
      work.recovery !== null
    )
      return null;
    const { epoch, game, session } = work;
    if (archived && dirty(work) && !options.discard) {
      const flushed =
        work.contentIssue?.kind === "not-saved" ||
        work.visibilityIssue?.kind === "not-saved"
          ? await this.retry()
          : await this.flush();
      if (!this.isCurrent(epoch) || !this.workspace) return null;
      if (!flushed || dirty(this.workspace)) {
        throw new GamesError(
          "unsaved_changes",
          "Save or discard pending changes before archiving.",
          409,
        );
      }
    }
    if (archived && options.discard) {
      this.cancelTimer();
    }
    const operationId = options.operationId ?? this.options.id();
    try {
      const receipt = await this.runRequest(
        () =>
          this.client.setArchived(session.context, {
            gameId: game.gameId,
            archived,
            operationId,
          }),
        () => this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch) || !this.workspace) return null;
      const current = this.workspace;
      const nextAudience = this.applyAudience(current.game, receipt);
      if (archived) {
        this.cancelTimer();
        const discardedPending =
          Boolean(options.discard) && current.pending.length > 0;
        const nextGame = freeze({
          ...nextAudience,
          title: receipt.title,
          savedAt: Math.max(current.game.savedAt, receipt.savedAt),
          archivedAt: receipt.archivedAt,
        });
        const nextEpoch = discardedPending ? this.newAttempt() : current.epoch;
        this.update({
          epoch: nextEpoch,
          game: nextGame,
          ...(discardedPending
            ? decodePersistedDrafts(nextGame, this.options.initialDraft)
            : {}),
          pending: [],
          sharing: null,
          firstDraftAt: null,
          draftDueAt: 0,
          force: false,
          contentIssue: archivedIssue,
          visibilityIssue: null,
        });
      } else {
        const nextGame = freeze({
          ...nextAudience,
          title: receipt.title,
          savedAt: Math.max(current.game.savedAt, receipt.savedAt),
          archivedAt: null,
        });
        this.update({
          game: nextGame,
          contentIssue:
            current.contentIssue?.kind === "archived"
              ? null
              : refreshedIssue(current.contentIssue, nextGame),
          visibilityIssue:
            current.visibilityIssue?.kind === "archived"
              ? null
              : refreshedIssue(current.visibilityIssue, nextGame),
        });
      }
      this.publish();
      if (!archived && this.workspace && dirty(this.workspace)) {
        this.schedule();
        if (!this.autosavePaused && !this.hidden) {
          void this.drain(this.workspace.epoch);
        }
      }
      return receipt;
    } catch (error) {
      if (error instanceof OpenSuperseded || !this.isCurrent(epoch))
        return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      throw error;
    }
  }

  async duplicate(
    options: {
      readonly title?: string;
      readonly visibility?: Visibility;
      readonly operationId?: string;
      readonly flush?: boolean;
    } = {},
  ): Promise<DuplicateReceipt | null> {
    const work = this.workspace;
    if (
      !work ||
      !this.isCurrent(work.epoch) ||
      work.recovering ||
      work.recovery !== null
    )
      return null;
    const { epoch, game, session } = work;
    if (options.flush !== false && dirty(work) && !isArchived(work)) {
      const flushed =
        work.contentIssue?.kind === "not-saved" ||
        work.visibilityIssue?.kind === "not-saved"
          ? await this.retry()
          : await this.flush();
      if (!this.isCurrent(epoch) || !this.workspace) return null;
      if (!flushed || dirty(this.workspace)) {
        throw new GamesError(
          "unsaved_changes",
          "Save pending changes before duplicating this game.",
          409,
        );
      }
    }
    const operationId = options.operationId ?? this.options.id();
    try {
      return await this.runRequest(
        () =>
          this.client.duplicateGame(session.context, {
            gameId: game.gameId,
            operationId,
            ...(options.title !== undefined ? { title: options.title } : {}),
            ...(options.visibility !== undefined
              ? { visibility: options.visibility }
              : {}),
          }),
        () => this.isCurrent(epoch),
      );
    } catch (error) {
      if (error instanceof OpenSuperseded || !this.isCurrent(epoch))
        return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      throw error;
    }
  }

  async deleteCurrent(
    operationId = this.options.id(),
  ): Promise<DeleteReceipt | null> {
    const work = this.workspace;
    if (!work || !this.isCurrent(work.epoch) || work.recovering) return null;
    const { epoch, game, session } = work;
    this.cancelTimer();
    try {
      const receipt = await this.runRequest(
        () =>
          this.client.deleteGame(session.context, {
            gameId: game.gameId,
            operationId,
          }),
        () => this.isCurrent(epoch),
      );
      if (!this.isCurrent(epoch)) return null;
      this.clear();
      return receipt;
    } catch (error) {
      if (error instanceof OpenSuperseded || !this.isCurrent(epoch))
        return null;
      if (isSessionFailure(error)) {
        this.lock();
        return null;
      }
      if (isGameNotFoundError(error)) {
        this.clear();
        return {
          gameId: game.gameId,
          deleted: true,
          reclaimedJobs: 0,
          deferredJobs: 0,
          reclaimedExports: 0,
          deferredExports: 0,
        };
      }
      throw error;
    }
  }

  /** True means the caller may finish navigating or sign out. */
  async leave(discard = false): Promise<boolean> {
    const epoch = this.epoch;
    if (
      !discard &&
      this.workspace &&
      dirty(this.workspace) &&
      !(await this.flush())
    )
      return false;
    if (this.epoch !== epoch) return false;
    this.clear();
    return true;
  }

  shouldWarnOnExit(): boolean {
    return this.workspace !== null && dirty(this.workspace);
  }

  setSessionOnlyWork(present: boolean): void {
    this.sessionOnlyWork = present;
  }

  lock(): void {
    const work = this.workspace;
    const epoch = this.newAttempt();
    this.loadAbort = null;
    this.opening = null;
    this.loadFailure = null;
    this.locked = work !== null && (dirty(work) || this.sessionOnlyWork);
    this.signedOut = !this.locked;
    if (this.locked) this.update({ epoch, recovering: false });
    else {
      this.workspace = null;
      this.session = null;
    }
    this.publish();
  }

  async resume(account: string): Promise<boolean> {
    const work = this.workspace;
    if (!this.locked || !work) return false;
    if (account !== work.session.account) {
      this.clear();
      return false;
    }
    const epoch = this.newAttempt();
    const abort = new AbortController();
    this.loadAbort = abort;
    this.loadFailure = null;
    this.publish();
    try {
      // Wait for a request already delivered under the old session before
      // assessing the current server revision.
      await this.sendFlight?.catch(() => {});
      if (epoch !== this.epoch) return false;
      const context = await this.client.connect(account, abort.signal);
      if (epoch !== this.epoch) return false;
      if (context !== work.session.context) {
        this.clear();
        return false;
      }
      const latest = owner(
        await this.client.detail(
          context,
          work.game.gameId,
          "detail",
          abort.signal,
        ),
        account,
      );
      if (epoch !== this.epoch) return false;
      const nextGame = freeze({
        ...this.applyAudience(work.game, latest),
        archivedAt: latest.archivedAt,
        hasStudioDraft: latest.hasStudioDraft,
      });
      const archivedNow = latest.archivedAt !== null;
      this.update({
        epoch,
        game: nextGame,
        sharing: archivedNow ? null : work.sharing,
        symbolsSupported: this.client.supportsSymbols(context),
        reelsSupported: this.client.supportsReels(context),
        recovering: false,
        contentIssue: archivedNow
          ? archivedIssue
          : latest.contentRevision === work.game.contentRevision
            ? work.contentIssue?.kind === "archived"
              ? null
              : refreshedIssue(work.contentIssue, latest)
            : conflict,
        visibilityIssue: archivedNow
          ? work.sharing !== null
            ? archivedIssue
            : refreshedIssue(work.visibilityIssue, latest)
          : work.visibilityIssue?.kind === "archived"
            ? null
            : refreshedIssue(work.visibilityIssue, latest),
      });
      this.locked = false;
      this.signedOut = false;
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        if (
          error instanceof GamesError &&
          error.code === "account_context_changed"
        )
          this.clear();
        else this.loadFailure = message(error);
      }
      return false;
    } finally {
      if (epoch === this.epoch) {
        this.loadAbort = null;
        this.publish();
        this.schedule();
      }
    }
  }

  clear(): void {
    this.newAttempt();
    this.loadAbort = null;
    this.workspace = null;
    this.session = null;
    this.opening = null;
    this.loadFailure = null;
    this.locked = false;
    this.autosavePaused = false;
    this.sessionOnlyWork = false;
    this.signedOut = false;
    this.publish();
  }
}

function applyChange(
  working: OwnerGame["working"],
  change: Change,
): OwnerGame["working"] {
  switch (change.type) {
    case "saveDraft":
      return {
        ...working,
        drafts: { ...working.drafts, [change.model]: change.draft },
      };
    case "setSelection":
      return {
        ...working,
        activeModel: change.activeModel,
        view: change.view,
        selectedRunId: change.selectedRunId,
      };
    case "appendRun":
      return {
        ...working,
        activeModel: "model" in change ? change.model : FIXED_MODEL,
        view: "run",
        selectedRunId: change.runId,
      };
    case "replaceSwaps":
      return working;
  }
}

function refreshedIssue(
  issue: SaveIssue | null,
  current: Audience,
): SaveIssue | null {
  return issue?.kind === "audience-review"
    ? audienceReview(
        issue.intended,
        {
          visibility: current.visibility,
          visibilityRevision: current.visibilityRevision,
        },
        issue.action,
      )
    : issue;
}

function validateRecoveryDraft(game: OwnerGame) {
  const { activeModel, drafts } = game.working;
  const raw = drafts[activeModel];
  const decoded =
    raw === undefined
      ? undefined
      : activeModel === FIXED_MODEL
        ? decodeFixedDraft(raw)
        : activeModel === SYMBOL_MODEL
          ? decodeSavedSymbolDraft(raw)
          : activeModel === REEL_MODEL
            ? decodeSavedReelDraft(raw)
            : undefined;
  if (decoded && decoded.status !== "ready") {
    throw new GamesError(
      "invalid_response",
      "The server’s active draft could not be restored safely.",
      0,
    );
  }
}

function optimisticSelection(
  work: Workspace,
): Pick<OwnerGame["working"], "activeModel" | "view" | "selectedRunId"> {
  let { activeModel, view, selectedRunId } = work.game.working;
  for (const { change } of work.pending) {
    if (change.type === "setSelection") {
      ({ activeModel, view, selectedRunId } = change);
    } else if (change.type === "appendRun") {
      activeModel = "model" in change ? change.model : FIXED_MODEL;
      view = "run";
      selectedRunId = change.runId;
    }
  }
  return Object.freeze({ activeModel, view, selectedRunId });
}
