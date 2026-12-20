import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  GenerationEvidenceError,
  GenerationOwnerError,
  GenerationRequestError,
  generationMessage,
  readGenerationInput,
} from "../runs/client";
import { readRunDraft, type RunDraftIdentity } from "../runs/draft-identity";
import { DraftNotice } from "../runs/draft-notice";
import { useGenerationSelection } from "../runs/selection";
import type { SavedGenerationRun } from "../runs/selection";
import { useStudioValue } from "../model/draft";
import {
  exportReadinessChrome,
  exportView,
  exportViews,
} from "../model/export-view";
import type { ExportView } from "../model/export-view";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import {
  activeWagerMode,
  formatWagerModeBadge,
  formatWagerMultiple,
} from "../model/wager-modes";
import { emitTourEvent, useTourHost } from "../stage-kit/signals";
import { PlaytestIcon, StageIcon, StrokeIcon } from "../stage-kit/icons";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { downloadPackage, reviewRun } from "./client";
import type { PackageKind, Readiness, Supplements } from "./client";
import { ReadinessChecks } from "./readiness";
import {
  EventInspector,
  JsonPreview,
  RoundFile,
  RoundReplay,
  useExportRound,
} from "./round";
import { ParSheetWorkspace } from "./par-sheet-view";
import "./export.css";
import "./readiness.css";

const exportTabTourIds: Readonly<Record<ExportView, string>> = {
  Readiness: "export-tab-readiness",
  Package: "export-tab-package",
  "PAR sheet": "export-tab-par-sheet",
  "Round replay": "export-tab-replay",
};

const views = exportViews;
const kinds = [
  { id: "verified", label: "Verified" },
  { id: "development", label: "Development" },
] as const;
const supplementOptions = [
  { id: "mathReport", label: "Math report" },
  { id: "replayEvidence", label: "Replay evidence" },
  { id: "visualKit", label: "Visual kit" },
] as const;

function artworkFileCount(count: number) {
  return `${count} artwork ${count === 1 ? "file" : "files"}`;
}

function visualKitHint(review: Readiness) {
  if (!review.visualKitAvailable)
    return "Not available. This run is not linked to a saved game with a theme or artwork.";
  return review.visualKitAssetCount
    ? `Theme, symbol styles and ${artworkFileCount(review.visualKitAssetCount)}.`
    : "Theme and symbol styles. This game has no uploaded artwork.";
}

type GenerationSelection = NonNullable<
  ReturnType<typeof useGenerationSelection>
>;

function OfflineVerifierLink() {
  return (
    <a
      href="/verify"
      target="_blank"
      rel="noopener noreferrer"
      className="studio-preview-outline"
    >
      Open Offline Verifier
    </a>
  );
}

function RunSelector({
  selection,
  run,
  disabled,
  readiness = false,
}: {
  selection: GenerationSelection | null;
  run: SavedGenerationRun | null | undefined;
  disabled?: boolean | undefined;
  readiness?: boolean;
}) {
  return (
    <select
      aria-label="Generation run"
      disabled={disabled}
      className={
        readiness
          ? "ui-field studio-export-readiness-picker"
          : "studio-export-select"
      }
      value={run?.id ?? ""}
      onChange={(event) => {
        const id = event.currentTarget.value;
        selection?.select(
          selection.saved.find((saved) => saved.id === id) ?? null,
        );
      }}
    >
      <option value="">Select a retained run</option>
      {selection?.saved.map(({ id }) => (
        <option key={id} value={id}>
          Run {id.slice(0, 8)}
        </option>
      ))}
    </select>
  );
}

export function Export({
  draft,
  stage,
  openStage,
  openPlaytest,
  gameTitle,
  shellSections,
  draftSave,
}: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  const tourHost = useTourHost();
  const viewSignal = exportView(draft);
  const run = selection?.current;
  const settled = selection?.settled ?? true;
  const runKey =
    selection && run
      ? `${selection.owner}/${run.id}/${run.inputDigest}/${run.resultDigest}`
      : null;
  const previousRunKey = useRef<string | null>(runKey);
  useLayoutEffect(() => {
    if (tourHost?.active) {
      previousRunKey.current = runKey;
      return;
    }
    const currentView = viewSignal.get();
    if (stage !== "export") {
      viewSignal.set("Readiness");
    } else if (runKey === null && settled) {
      if (currentView !== "Readiness" && currentView !== "PAR sheet") {
        viewSignal.set("Readiness");
      }
    } else if (
      previousRunKey.current !== null &&
      previousRunKey.current !== runKey &&
      currentView !== "PAR sheet"
    ) {
      viewSignal.set("Readiness");
    }
    previousRunKey.current = runKey;
  }, [viewSignal, runKey, settled, stage, tourHost?.active]);
  if (stage !== "export") return null;
  if (selection && run) {
    return (
      <div className="studio-export-flow">
        <ReviewRun
          key={runKey ?? run.id}
          run={run}
          owner={selection.owner}
          draft={draft}
          selection={selection}
          openStage={openStage}
          draftSave={draftSave}
          {...(openPlaytest ? { openPlaytest } : {})}
          {...(gameTitle !== undefined ? { gameTitle } : {})}
          {...(shellSections ? { shellSections } : {})}
        />
      </div>
    );
  }
  return (
    <DraftExport
      draft={draft}
      selection={selection}
      run={run}
      openStage={openStage}
      {...(openPlaytest ? { openPlaytest } : {})}
      {...(gameTitle !== undefined ? { gameTitle } : {})}
      {...(shellSections ? { shellSections } : {})}
    />
  );
}

function DraftExport({
  draft,
  selection,
  run,
  openStage,
  openPlaytest,
  gameTitle,
  shellSections,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  selection: GenerationSelection | null;
  run: SavedGenerationRun | null | undefined;
  openStage: EditorProps<LinesDraft>["openStage"];
  openPlaytest?: EditorProps<LinesDraft>["openPlaytest"];
  gameTitle?: string;
  shellSections?: boolean | undefined;
}) {
  const viewSignal = exportView(draft);
  const view = useStudioValue(viewSignal);
  const revision = useStudioValue(draft.revision);
  const activeWager = activeWagerMode(revision.value);
  const effectiveDraftView = view === "PAR sheet" ? "PAR sheet" : "Readiness";
  return (
    <div className="studio-export-flow">
      <div className="studio-export-top">
        <div className="studio-export-meta">
          <strong>Export</strong>
          {activeWager && (
            <small className="studio-export-digests">
              {formatWagerMultiple(activeWager.cost)} {activeWager.label}
            </small>
          )}
        </div>
        <div className="studio-preview-actions">
          {openPlaytest && (
            <button
              type="button"
              className="studio-preview-outline"
              onClick={() => openPlaytest({ fromStage: "export" })}
            >
              ▶ Playtest
            </button>
          )}
          <OfflineVerifierLink />
          <RunSelector selection={selection} run={run} />
        </div>
      </div>
      {!shellSections && (
        <nav aria-label="Export views" className="studio-export-tabs">
          {views.map((name) => {
            const runOnly = name === "Package" || name === "Round replay";
            return (
              <button
                key={name}
                type="button"
                data-tour={exportTabTourIds[name]}
                aria-pressed={effectiveDraftView === name}
                disabled={runOnly}
                onClick={() => viewSignal.set(name)}
              >
                {name}
              </button>
            );
          })}
        </nav>
      )}
      {effectiveDraftView === "PAR sheet" ? (
        <ParSheetWorkspace
          source={{
            kind: "draft",
            draft,
            ...(gameTitle !== undefined ? { gameTitle } : {}),
          }}
          openStage={openStage}
        />
      ) : (
        <>
          <section className="studio-preview-card">
            <h2>Readiness</h2>
            <p className="studio-export-muted">
              Select a retained Generation run to review its export evidence.
            </p>
            <div>
              <button
                type="button"
                className="studio-preview-soft"
                onClick={() => openStage("generate")}
              >
                Go to Generate
              </button>
            </div>
          </section>
          <StageInspector title="Export settings">
            <div className="studio-export-inspector">
              <p className="studio-export-hint">
                Select a retained Generation run to configure package settings
                and download an archive.
              </p>
            </div>
          </StageInspector>
        </>
      )}
    </div>
  );
}

function ReviewRun({
  draft,
  run,
  owner,
  selection,
  openStage,
  openPlaytest,
  gameTitle,
  shellSections,
  draftSave,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  run: SavedGenerationRun;
  owner: string;
  selection: GenerationSelection;
  openStage: EditorProps<LinesDraft>["openStage"];
  openPlaytest?: EditorProps<LinesDraft>["openPlaytest"];
  gameTitle?: string;
  shellSections?: boolean | undefined;
  draftSave: EditorProps<LinesDraft>["draftSave"];
}) {
  const [state, setState] = useState<
    { data: Readiness } | { error: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  const [input, setInput] = useState<RunDraftIdentity | null>();

  useEffect(() => {
    const controller = new AbortController();
    void readGenerationInput(run.id, controller.signal)
      .then((artifact) =>
        artifact.digest === run.inputDigest
          ? readRunDraft(artifact.data)
          : null,
      )
      .catch(() => null)
      .then((identity) => {
        if (!controller.signal.aborted) setInput(identity);
      });
    void reviewRun(run, owner, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [run, owner, attempt]);

  const invalidate = useCallback((error: string) => setState({ error }), []);

  if (state && "data" in state) {
    return (
      <RunEvidence
        review={state.data}
        run={run}
        owner={owner}
        draft={draft}
        input={input}
        selection={selection}
        openStage={openStage}
        draftSave={draftSave}
        {...(openPlaytest ? { openPlaytest } : {})}
        {...(gameTitle !== undefined ? { gameTitle } : {})}
        {...(shellSections ? { shellSections } : {})}
        invalidate={invalidate}
      />
    );
  }

  return (
    <>
      <div className="studio-export-top">
        <strong>Run {run.id.slice(0, 8)}</strong>
        <div className="studio-preview-actions">
          {openPlaytest && (
            <button
              type="button"
              className="studio-preview-outline"
              data-tour="export-playtest-run"
              onClick={() => openPlaytest({ fromStage: "export" })}
            >
              ▶ Playtest run
            </button>
          )}
          <OfflineVerifierLink />
          <RunSelector selection={selection} run={run} />
        </div>
      </div>
      <section className="studio-preview-card">
        <h2>Readiness</h2>
        {state ? (
          <>
            <p role="alert">
              <strong>Export blocked.</strong> {state.error}
            </p>
            <div>
              <button
                type="button"
                className="studio-preview-outline"
                onClick={() => {
                  setState(null);
                  setAttempt(attempt + 1);
                }}
              >
                Recheck run
              </button>
            </div>
          </>
        ) : (
          <p role="status" className="studio-export-muted">
            Checking frozen run evidence…
          </p>
        )}
      </section>
      <StageInspector title="Export settings">
        <div className="studio-export-inspector">
          {state ? (
            <div className="studio-export-note warn">
              Verification failure blocks export. Recheck or rebuild this run
              before packaging.
            </div>
          ) : (
            <p role="status" className="studio-export-hint">
              Checking frozen run evidence…
            </p>
          )}
        </div>
      </StageInspector>
    </>
  );
}

function RunEvidence({
  review,
  run,
  owner,
  draft,
  input,
  selection,
  openStage,
  openPlaytest,
  gameTitle,
  shellSections,
  draftSave,
  invalidate,
}: {
  review: Readiness;
  run: SavedGenerationRun;
  owner: string;
  draft: EditorProps<LinesDraft>["draft"];
  input: RunDraftIdentity | null | undefined;
  selection: GenerationSelection;
  openStage: EditorProps<LinesDraft>["openStage"];
  openPlaytest?: EditorProps<LinesDraft>["openPlaytest"];
  gameTitle?: string;
  shellSections?: boolean | undefined;
  draftSave: EditorProps<LinesDraft>["draftSave"];
  invalidate: (message: string) => void;
}) {
  const { openInspector } = useStageInspector();
  const tourHost = useTourHost();
  const viewSignal = exportView(draft);
  const view = useStudioValue(viewSignal);
  const setView = (next: ExportView) => {
    viewSignal.set(next);
  };
  const [kind, setKind] = useState<PackageKind>(
    review.blocked.verified === null ? "verified" : "development",
  );
  const [options, setOptions] = useState<Supplements>({
    mathReport: true,
    replayEvidence: true,
    visualKit: false,
  });
  const [selectedFile, setSelectedFile] = useState("manifest.json");
  const [selectedOrdinal, setSelectedOrdinal] = useState<number | undefined>(
    () => {
      if (tourHost?.active) {
        const highest = review.rounds.reduce<
          Readiness["rounds"][number] | undefined
        >(
          (best, item) =>
            !best || BigInt(item.payout) > BigInt(best.payout) ? item : best,
          undefined,
        );
        if (highest && highest.payout !== "0") return highest.ordinal;
      }
      return (
        review.rounds.find(({ payout }) => payout !== "0")?.ordinal ??
        review.rounds[0]?.ordinal
      );
    },
  );
  const [eventIndex, setEventIndex] = useState(0);
  const [status, setStatus] = useState<{ message: string; failed: boolean }>();
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      const cancelled = request.current;
      if (!cancelled) return;
      // Activity hides this view and preserves its state during Playtest.
      request.current = null;
      cancelled.abort();
      setPending(false);
    },
    [],
  );

  const selectedRound = review.rounds.find(
    (item) => item.ordinal === selectedOrdinal,
  );
  const replayState = useExportRound(
    run,
    owner,
    review,
    view === "Round replay" ? selectedRound : undefined,
  );

  const startDownload = useCallback(async () => {
    if (
      request.current ||
      draftSave ||
      draft.pending.get() ||
      review.blocked[kind] !== null
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setStatus(undefined);
    try {
      await downloadPackage(run, owner, kind, options, controller.signal);
      if (!controller.signal.aborted)
        setStatus({ message: "Package download started.", failed: false });
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = generationMessage(error);
        if (
          error instanceof GenerationEvidenceError ||
          error instanceof GenerationOwnerError ||
          (error instanceof GenerationRequestError &&
            [401, 403, 404, 409, 422].includes(error.status))
        )
          invalidate(message);
        else setStatus({ message, failed: true });
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }, [
    draft.pending,
    draftSave,
    invalidate,
    kind,
    options,
    owner,
    review.blocked,
    run,
  ]);

  const readiness = view === "Readiness";
  const phone = usePhoneLayout();
  const blocked = Boolean(draftSave) || review.blocked[kind] !== null;
  const downloadLabel = pending ? "Verifying package…" : "Verify and download";
  const math = review.mathHash.slice(0, 8);
  const plan = review.planHash.slice(0, 8);
  useLayoutEffect(() => {
    if (!shellSections || !readiness) return;
    const chrome = exportReadinessChrome(draft);
    chrome.set({
      subtitle: `Math ${math} · frozen payout plan ${plan}`,
      actions: {
        primary: {
          label: downloadLabel,
          icon: (
            <StageIcon stage="export" className="studio-export-download-icon" />
          ),
          onClick: () => void startDownload(),
          disabled: blocked || pending,
        },
        accessory: ({ phone, disabled }) =>
          phone ? (
            <button
              type="button"
              className="button button-secondary button-icon"
              aria-label="Package settings"
              disabled={disabled}
              onClick={openInspector}
            >
              <StrokeIcon>
                <path d="M4 7h16M4 12h16M4 17h10" />
              </StrokeIcon>
            </button>
          ) : (
            <RunSelector
              run={run}
              selection={selection}
              disabled={disabled}
              readiness
            />
          ),
        running: pending,
      },
    });
    return () => chrome.set(undefined);
  }, [
    blocked,
    downloadLabel,
    draft,
    math,
    openInspector,
    pending,
    plan,
    readiness,
    run,
    selection,
    shellSections,
    startDownload,
  ]);

  function changeKind(next: PackageKind) {
    setKind(next);
    setStatus(undefined);
  }

  function changeOptions(next: Supplements) {
    setOptions(next);
    setStatus(undefined);
  }

  return (
    <>
      {!readiness && (
        <div className="studio-export-top">
          <div className="studio-export-meta">
            <strong>
              Revision {review.revision?.slice(0, 8) ?? "unsaved"}
            </strong>
            <small className="studio-export-digests">
              {review.wagerMode && (
                <>
                  <strong>{formatWagerModeBadge(review.wagerMode)}</strong>{" "}
                  ·{" "}
                </>
              )}
              Math <code>{review.mathHash.slice(0, 12)}</code> · Frozen payout
              plan <code>{review.planHash.slice(0, 12)}</code>
            </small>
          </div>
          <div className="studio-preview-actions">
            {openPlaytest && (
              <button
                type="button"
                className="studio-preview-outline"
                data-tour="export-playtest-run"
                onClick={() => openPlaytest({ fromStage: "export" })}
              >
                ▶ Playtest run
              </button>
            )}
            <OfflineVerifierLink />
            <RunSelector selection={selection} run={run} />
          </div>
        </div>
      )}
      {!shellSections && (
        <nav aria-label="Export views" className="studio-export-tabs">
          {views.map((name) => (
            <button
              key={name}
              type="button"
              data-tour={exportTabTourIds[name]}
              aria-pressed={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </nav>
      )}
      {readiness && (
        <div className="studio-export-readiness">
          {(!shellSections || phone) && (
            <div
              className="studio-export-readiness-run"
              data-shell={shellSections || undefined}
            >
              <RunSelector selection={selection} run={run} readiness />
              <span className="ui-label">
                Math <code>{math}</code>
              </span>
              {!shellSections && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={blocked || pending}
                  onClick={() => void startDownload()}
                >
                  {downloadLabel}
                </button>
              )}
            </div>
          )}
          <ReadinessChecks
            review={review}
            draftSave={draftSave}
            integrity={status && !status.failed ? "passed" : "skipped"}
            onInspectPackage={() => setView("Package")}
            onReviewMissing={() => openStage("generate")}
          />
          {pending && (
            <p role="status">The server is checking the serialized package.</p>
          )}
          {status && (
            <p role={status.failed ? "alert" : "status"}>{status.message}</p>
          )}
        </div>
      )}
      {view === "Package" && (
        <PackageFiles
          run={run}
          owner={owner}
          review={review}
          kind={kind}
          options={options}
          selected={selectedFile}
          onSelect={setSelectedFile}
          onReplay={() => setView("Round replay")}
        />
      )}
      {view === "PAR sheet" && (
        <ParSheetWorkspace
          source={{
            kind: "run",
            run,
            owner,
            ...(gameTitle !== undefined ? { gameTitle } : {}),
          }}
          openStage={openStage}
        />
      )}
      {view === "Round replay" && (
        <RoundReplay
          review={review}
          draft={draft}
          ordinal={selectedOrdinal}
          onSelectOrdinal={(next) => {
            setSelectedOrdinal(next);
            setEventIndex(0);
          }}
          index={eventIndex}
          onSelectIndex={setEventIndex}
          onInspectEvent={(next) => {
            setEventIndex(next);
            openInspector();
          }}
          replayState={replayState}
        />
      )}
      <div className="studio-export-draft-notice">
        {input === undefined ? (
          <p className="studio-preview-card" role="status">
            Checking this run against the current draft…
          </p>
        ) : (
          <DraftNotice
            draft={draft}
            frozen={{
              mathHash: review.mathHash,
              payoutPlan:
                input?.mathHash === review.mathHash ? input.payoutPlan : null,
            }}
          />
        )}
      </div>
      {view !== "PAR sheet" && (
        <StageInspector
          title={
            view === "Round replay" ? "Event inspector" : "Export settings"
          }
        >
          {view === "Round replay" ? (
            <EventInspector
              replayState={replayState}
              index={eventIndex}
              onViewPackage={() => {
                setSelectedFile("events.ndjson");
                setView("Package");
              }}
            />
          ) : (
            <ExportSettings
              review={review}
              kind={kind}
              options={options}
              pending={pending}
              status={status}
              onKindChange={changeKind}
              onOptionsChange={changeOptions}
              onDownload={() => void startDownload()}
              saveReason={draftSave?.reason}
              readiness={readiness}
              onPlaytest={
                openPlaytest
                  ? () => openPlaytest({ fromStage: "export" })
                  : undefined
              }
            />
          )}
        </StageInspector>
      )}
    </>
  );
}

function ReadinessPackage({
  review,
  kind,
  options,
  pending,
  onKindChange,
  onOptionsChange,
  onPlaytest,
}: {
  review: Readiness;
  kind: PackageKind;
  options: Supplements;
  pending: boolean;
  onKindChange: (kind: PackageKind) => void;
  onOptionsChange: (options: Supplements) => void;
  onPlaytest: (() => void) | undefined;
}) {
  const files = [
    ["Game definition", "Frozen"],
    ["Rounds and weights", review.rounds.length.toLocaleString()],
    ["Verification record", "Manifest"],
    ...supplementOptions
      .filter(
        ({ id }) =>
          options[id] && (id !== "visualKit" || review.visualKitAvailable),
      )
      .map(({ id, label }) => [
        label,
        id === "visualKit" && review.visualKitAssetCount
          ? artworkFileCount(review.visualKitAssetCount)
          : "JSON",
      ]),
  ];
  return (
    <div className="studio-export-readiness-package">
      <div>
        <h2 className="ui-heading">Package</h2>
        <p className="ui-label">
          <code>emotiona-rounds.tar</code>
        </p>
      </div>
      <div>
        <fieldset className="studio-export-package-type" disabled={pending}>
          <legend className="studio-preview-sr-only">Type</legend>
          <div className="studio-export-package-type-line">
            <span aria-hidden="true" className="ui-label">
              Type
            </span>
            <div className="ui-segments">
              {kinds.map(({ id, label }) => (
                <label
                  key={id}
                  className="studio-export-package-kind"
                  title={review.blocked[id] ?? undefined}
                >
                  <input
                    className="studio-export-package-input"
                    type="radio"
                    name="export-kind"
                    value={id}
                    checked={kind === id && review.blocked[id] === null}
                    disabled={review.blocked[id] !== null}
                    onChange={() => onKindChange(id)}
                  />
                  <span className="button">{label}</span>
                </label>
              ))}
            </div>
          </div>
        </fieldset>
        {kind === "development" && review.blocked.development === null && (
          <p className="ui-label">
            Development only. The manifest discloses any distinct-seed
            shortfall.
          </p>
        )}
        {review.blocked[kind] && (
          <p className="ui-label">{review.blocked[kind]}</p>
        )}
        <fieldset
          className="studio-export-package-options"
          disabled={pending || review.blocked[kind] !== null}
        >
          <legend className="studio-preview-sr-only">Include</legend>
          {supplementOptions.map(({ id, label }) => {
            const unavailable =
              id === "visualKit" && !review.visualKitAvailable;
            const hint = id === "visualKit" ? visualKitHint(review) : undefined;
            return (
              <label
                key={id}
                className="studio-export-package-option"
                title={hint}
              >
                <input
                  className="studio-export-package-input"
                  type="checkbox"
                  aria-label={label}
                  checked={options[id] && !unavailable}
                  disabled={unavailable}
                  aria-describedby={
                    hint ? "export-readiness-visual-kit" : undefined
                  }
                  onChange={(event) =>
                    onOptionsChange({
                      ...options,
                      [id]: event.currentTarget.checked,
                    })
                  }
                />
                <span>{label}</span>
                <span
                  aria-hidden="true"
                  className="studio-export-package-toggle"
                />
                {hint && (
                  <small
                    id="export-readiness-visual-kit"
                    className="studio-preview-sr-only"
                  >
                    {hint}
                  </small>
                )}
              </label>
            );
          })}
        </fieldset>
      </div>
      <div className="studio-export-package-contents">
        <h3 className="ui-eyebrow">Contents</h3>
        <ul>
          {files.map(([name, detail]) => (
            <li key={name}>
              <StrokeIcon size={14}>
                <path d="M7 3h7l4 4v14H7zM14 3v4h4" />
              </StrokeIcon>
              {name}
              <span className="ui-label">{detail}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="studio-export-readiness-links">
        {onPlaytest && (
          <button
            type="button"
            className="button button-secondary"
            data-tour="export-playtest-run"
            onClick={onPlaytest}
          >
            <PlaytestIcon /> Playtest run
          </button>
        )}
        <a
          className="button"
          href="/verify"
          aria-label="Open Offline Verifier"
          target="_blank"
          rel="noopener noreferrer"
        >
          Offline verifier{" "}
          <StrokeIcon size={14}>
            <path d="M14 5h5v5M19 5l-8 8M11 6H6v12h12v-5" />
          </StrokeIcon>
        </a>
      </div>
    </div>
  );
}

function ExportSettings({
  review,
  kind,
  options,
  pending,
  status,
  onKindChange,
  onOptionsChange,
  onDownload,
  saveReason,
  readiness,
  onPlaytest,
}: {
  review: Readiness;
  kind: PackageKind;
  options: Supplements;
  pending: boolean;
  status: { message: string; failed: boolean } | undefined;
  onKindChange: (kind: PackageKind) => void;
  onOptionsChange: (options: Supplements) => void;
  onDownload: () => void;
  saveReason: string | undefined;
  readiness: boolean;
  onPlaytest: (() => void) | undefined;
}) {
  if (readiness)
    return (
      <ReadinessPackage
        {...{
          review,
          kind,
          options,
          pending,
          onKindChange,
          onOptionsChange,
          onPlaytest,
        }}
      />
    );
  const blocked = review.blocked[kind] !== null;
  const bothBlocked = review.blocked.development !== null;
  return (
    <div className="studio-export-settings">
      <fieldset className="studio-export-fieldset" disabled={pending}>
        <legend>Package type</legend>
        {kinds.map(({ id, label }) => {
          const isBlocked = review.blocked[id] !== null;
          const checked = kind === id && !isBlocked;
          const descriptionId = `export-kind-${id}-desc`;
          return (
            <div
              key={id}
              className={`studio-export-choice${checked ? " active" : ""}`}
              data-disabled={isBlocked ? "true" : undefined}
              onClick={() => {
                if (!isBlocked && !pending) onKindChange(id);
              }}
            >
              <label className="studio-export-choice-label">
                <input
                  type="radio"
                  className="studio-preview-sr-only"
                  name="export-kind"
                  value={id}
                  disabled={isBlocked}
                  checked={checked}
                  aria-describedby={descriptionId}
                  onChange={() => onKindChange(id)}
                />
                <strong>{label}</strong>
              </label>
              <small id={descriptionId}>
                {id === "verified"
                  ? "Requires all mandatory checks."
                  : "Integration testing with disclosed gaps."}
              </small>
            </div>
          );
        })}
      </fieldset>
      <div className="studio-export-line">
        <fieldset
          className="studio-export-fieldset"
          disabled={pending || blocked}
        >
          <legend>Include</legend>
          {supplementOptions.map(({ id, label }) => {
            const hint = id === "visualKit" ? visualKitHint(review) : undefined;
            const unavailable =
              id === "visualKit" && !review.visualKitAvailable;
            return (
              <Fragment key={id}>
                <label className="studio-export-checkbox" title={hint}>
                  <input
                    type="checkbox"
                    checked={options[id] && !unavailable}
                    disabled={unavailable}
                    aria-describedby={hint && "export-visual-kit-hint"}
                    onChange={(event) =>
                      onOptionsChange({
                        ...options,
                        [id]: event.currentTarget.checked,
                      })
                    }
                  />
                  {label}
                </label>
                {hint && (
                  <small
                    id="export-visual-kit-hint"
                    className="studio-export-checkbox-hint"
                  >
                    {hint}
                  </small>
                )}
              </Fragment>
            );
          })}
          <p className="studio-export-hint">
            Core files and check status are always included.
          </p>
        </fieldset>
      </div>
      <div
        className={`studio-export-note${bothBlocked || kind === "development" ? " warn" : ""}`}
      >
        {bothBlocked
          ? "Verification failure blocks export."
          : kind === "development"
            ? "Marked for development only. The manifest discloses any distinct-seed shortfall."
            : "All required checks passed for this frozen run."}
      </div>
      <button
        className="studio-preview-primary studio-export-download"
        type="button"
        disabled={pending || blocked || Boolean(saveReason)}
        onClick={onDownload}
      >
        {pending ? "Verifying package…" : "Verify and download"}
      </button>
      <p className="studio-export-hint">
        {saveReason ??
          "The server verifies and reopens the archive before download."}
      </p>
      {pending && (
        <p role="status" className="studio-export-hint">
          The server is checking the serialized package.
        </p>
      )}
      {status && (
        <p
          role={status.failed ? "alert" : "status"}
          className={`studio-export-note${status.failed ? " warn" : ""}`}
        >
          {status.message}
        </p>
      )}
    </div>
  );
}

function PackageFiles({
  run,
  owner,
  review,
  kind,
  options,
  selected,
  onSelect,
  onReplay,
}: {
  run: SavedGenerationRun;
  owner: string;
  review: Readiness;
  kind: PackageKind;
  options: Supplements;
  selected: string;
  onSelect: (name: string) => void;
  onReplay: () => void;
}) {
  const odds = {
    totalMass: review.retainedMass,
    hitRate: review.assignedHitRate,
    rtp: review.assignedRtp,
    roundCount: review.rounds.length,
  };
  const files = [
    {
      name: "definition.json",
      description: "Resolved definition",
      value: review.definition,
    },
    {
      name: "targets.json",
      description: "Frozen payout allocation, settings and checkpoint",
      value: review.targets,
    },
    {
      name: "pool.ndjson",
      description: "First five weighted records",
      value: review.samplePool,
    },
    {
      name: "events.ndjson",
      description: "Sample retained round",
      value: null,
    },
  ];
  if (options.mathReport)
    files.push({
      name: "math-report.json",
      description: "Math report field summary",
      value: { odds, payoutWeights: review.payoutWeights },
    });
  if (options.replayEvidence)
    files.push({
      name: "replay-evidence.json",
      description: "Replay evidence field summary",
      value: {
        roundCount: review.rounds.length,
        checkpointSha256: review.checkpointSha256,
      },
    });
  if (options.visualKit)
    files.push({
      name: "visual-kit.json",
      description: `Visual kit field summary, with ${artworkFileCount(review.visualKitAssetCount)} under assets/`,
      value: { assetCount: review.visualKitAssetCount },
    });
  const eventCapabilities = review.requiredEventCapabilities;
  files.unshift({
    name: "manifest.json",
    description: "Manifest field summary",
    value: {
      version:
        eventCapabilities === null
          ? null
          : options.visualKit
            ? 9
            : review.retentionPolicy === "per-bucket"
              ? 8
              : eventCapabilities.length > 0
                ? 7
                : review.targets.diversityFits
                  ? 6
                  : review.distributionHash
                    ? 5
                    : review.maximumReturnPolicy
                      ? 4
                      : options.mathReport || options.replayEvidence
                        ? 3
                        : 2,
      ...(eventCapabilities?.length && {
        requiredEventCapabilities: eventCapabilities,
      }),
      kind,
      origin: {
        runId: run.id,
        revisionId: review.revision,
        inputDigest: run.inputDigest,
        resultDigest: run.resultDigest,
      },
      mathHash: review.mathHash,
      planHash: review.planHash,
      runHash: review.runHash,
      ...(review.distributionHash && {
        distributionHash: review.distributionHash,
      }),
      ...(review.wagerMode && { wager: review.wager.toString() }),
      odds,
      ...(review.maximumReturnPolicy && {
        maximumReturn: { policy: review.maximumReturnPolicy },
      }),
      seedShortfalls: kind === "development" ? review.developmentGaps : [],
      files: files.map(({ name }) => name),
    },
  });
  const file = files.find(({ name }) => name === selected) ?? files[0];
  return (
    <>
      <section className="studio-preview-card">
        <div className="studio-export-row">
          <h2>Package contents</h2>
          <small>{files.length} files</small>
        </div>
        <p className="studio-export-muted">
          Select a file to inspect its package preview.
        </p>
        <div
          className="studio-export-files"
          role="group"
          aria-label="Package files"
          data-tour="export-package-files"
        >
          {files.map((item) => {
            const chosen = item.name === file?.name;
            return (
              <button
                key={item.name}
                type="button"
                className={`studio-export-file${chosen ? " chosen" : ""}`}
                aria-pressed={chosen}
                onClick={() => {
                  onSelect(item.name);
                  emitTourEvent({ type: "export:package-card" });
                }}
              >
                <span className="studio-export-ext" aria-hidden="true">
                  {"{ }"}
                </span>
                <span className="studio-export-file-info">
                  <strong>{item.name}</strong>
                  <small>{item.description}</small>
                </span>
                <span className="studio-export-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            );
          })}
        </div>
      </section>
      {file && (
        <section className="studio-preview-card">
          <div className="studio-export-row">
            <h3>{file.name}</h3>
            {file.name === "events.ndjson" ? (
              <button
                type="button"
                className="studio-preview-soft studio-export-small-btn"
                onClick={onReplay}
              >
                Step through →
              </button>
            ) : (
              <small>Preview</small>
            )}
          </div>
          {file.name === "events.ndjson" ? (
            <RoundFile run={run} owner={owner} review={review} />
          ) : (
            <JsonPreview value={file.value} />
          )}
        </section>
      )}
    </>
  );
}
