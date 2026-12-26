import { useEffect, useRef, useState } from "react";
import { isGameNotFoundError } from "../games/client";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { untilTurnEnds } from "../model/opening-turn";
import { useClosed } from "../stage-kit/dismissal";
import { showUnfinished } from "@slotbench/ui/toast";
import { encodeEditor, operationId } from "../games/revision-client";
import { maxImportBytes, tableHeaders } from "./input";
import {
  adoptLibraryParts,
  exportDefinition,
  libraryParts,
  librarySymbolMappings,
  previewDefinition,
  previewTable,
} from "./imports";
import type { LibraryPart } from "./imports";
import type { ImportFormat, LibraryClient, LibraryRevision } from "./client";
import "./library.css";

type Preview = {
  title: string;
  value: LinesDraft;
  source: { templateId: string; origin: string } | { format: ImportFormat };
  base?: LinesDraft;
};

function download(value: LinesDraft) {
  const url = URL.createObjectURL(
    new Blob([exportDefinition(value)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "lines-definition.json";
  link.click();
  // Let the browser claim the URL before releasing it.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function summarize(value: LinesDraft) {
  return `${value.symbols.length} symbols · ${value.lines.length} paths · ${value.awards.length} pays · Reel stops ${value.strips.map((strip) => strip.length).join(" / ")}`;
}

function DraftLibrary({
  draft,
  ...props
}: LibraryPanelProps & { draft: StudioDraft<LinesDraft> }) {
  const current = useStudioValue(draft.revision).value;
  const pending = useStudioValue(draft.pending);
  const dirty = useStudioValue(draft.dirty);
  return (
    <LibraryPanel
      {...props}
      current={current}
      pending={pending}
      dirty={dirty}
      apply={(basedOn, value, title) => {
        if (draft.pending.get() || draft.revision.get().value !== basedOn)
          throw new Error("The draft changed. Preview the adoption again.");
        draft.edit(title, () => value);
      }}
    />
  );
}

interface LibraryPanelProps {
  client: LibraryClient;
  /** The member chose a new draft to open. Runs before it is created. */
  onOpening: (trigger: HTMLElement) => AbortSignal;
  open: (id: string, turn: AbortSignal) => Promise<void>;
  shared?: LibraryRevision;
  name?: string;
  sourceGameId?: string;
  onSourceGameMissing?: () => void;
  /** Reports a change that a closing view would abandon. */
  onBusyChange?: (busy: boolean) => void;
}

/** The library without its disclosure, for a view of its own. */
export function LibraryControls({
  draft,
  ...panel
}: LibraryPanelProps & { draft?: StudioDraft<LinesDraft> }) {
  return draft ? (
    <DraftLibrary {...panel} draft={draft} />
  ) : (
    <LibraryPanel {...panel} />
  );
}

export function PersonalLibrary({
  hint,
  ...props
}: LibraryPanelProps & {
  draft?: StudioDraft<LinesDraft>;
  /** A line beside the title, where the disclosure stands as its own block. */
  hint?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="studio-library"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        {hint ? (
          <>
            <span>Personal library</span> <small>{hint}</small>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </>
        ) : (
          "Personal library"
        )}
      </summary>
      {expanded && <LibraryControls {...props} />}
    </details>
  );
}

function LibraryPanel({
  client,
  onOpening,
  open,
  shared,
  name,
  sourceGameId,
  onSourceGameMissing,
  onBusyChange,
  current,
  pending,
  dirty,
  apply,
}: LibraryPanelProps & {
  current?: LinesDraft;
  pending?: boolean;
  dirty?: boolean;
  apply?: (base: LinesDraft, value: LinesDraft, title: string) => void;
}) {
  const [templates, setTemplates] =
    useState<Awaited<ReturnType<LibraryClient["list"]>>>();
  const [selected, setSelected] = useState("");
  const [templateName, setTemplateName] = useState(name ?? "");
  const [draftName, setDraftName] = useState("");
  const [format, setFormat] = useState<ImportFormat>("definition");
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [remove, setRemove] = useState(false);
  const [parts, setParts] = useState<LibraryPart[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [adoption, setAdoption] = useState<{
    base: LinesDraft;
    value: LinesDraft;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const busyRef = useRef(false);
  const closed = useClosed();
  const retry = useRef<{ key: string; id: string } | undefined>(undefined);
  const reportBusy = useRef(onBusyChange);
  reportBusy.current = onBusyChange;
  useEffect(() => {
    reportBusy.current?.(busy);
    return () => reportBusy.current?.(false);
  }, [busy]);
  const symbolMappings =
    preview && current
      ? librarySymbolMappings(current, preview.value, parts)
      : [];

  useEffect(() => {
    const controller = new AbortController();
    void client.list(controller.signal).then(setTemplates, (error: unknown) => {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : "Could not load the library.",
        );
    });
    return () => controller.abort();
  }, [client]);

  /** `saving` names work to report if it fails after the library closes. */
  async function action(
    work: () => void | Promise<void>,
    saving?: "Saving the template" | "Removing the template",
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "Could not complete the library action.";
      if (saving && closed()) showUnfinished(saving, reason);
      else setError(reason);
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }

  function keyFor(key: string, create: () => string) {
    if (retry.current?.key !== key) retry.current = { key, id: create() };
    return retry.current.id;
  }

  function show(next?: Preview) {
    setPreview(next);
    setRemove(false);
    retry.current = undefined;
    setDraftName(next?.title ?? "");
    setParts([]);
    setMapping({});
    setAdoption(undefined);
  }

  function inspect(text: string) {
    show();
    if (format === "definition") {
      show({
        title: "Imported Lines",
        value: previewDefinition(text),
        source: { format },
      });
    } else {
      show({
        title: "Imported Lines",
        value: previewTable(
          text,
          current ?? orchardLines,
          format === "reelTable" ? "strips" : "paytable",
        ),
        source: { format },
        ...(current && { base: current }),
      });
    }
  }

  /** The templates, or nothing if a closed library couldn't read them. */
  async function refreshedList() {
    try {
      return await client.list();
    } catch (error) {
      // The change was made, so there is nothing to report.
      if (!closed()) throw error;
      return undefined;
    }
  }

  async function saveTemplate(revision?: LibraryRevision) {
    const title = (revision?.title ?? templateName).trim();
    const source = revision?.revisionId ?? (current && encodeEditor(current));
    const id = keyFor(
      `template:${title}:${sourceGameId ?? ""}:${source ?? ""}`,
      () => crypto.randomUUID(),
    );
    try {
      if (revision) await client.saveRevision(id, revision);
      else if (current) await client.save(id, title, current, sourceGameId);
    } catch (error) {
      if (sourceGameId && isGameNotFoundError(error)) {
        retry.current = undefined;
        onSourceGameMissing?.();
      }
      throw error;
    }
    // Saved. A list nobody sees needn't refresh, or report that it couldn't.
    if (closed()) return;
    const entries = await refreshedList();
    if (!entries) return;
    retry.current = undefined;
    setTemplates(entries);
    setSelected(id);
    setStatus("Template saved");
  }

  const blocked = busy || pending;
  const table =
    format === "definition"
      ? null
      : format === "reelTable"
        ? "strips"
        : "paytable";

  return (
    <section className="studio-library-work" aria-label="Library controls">
      {current && (
        <div className="studio-saved-controls">
          <label>
            Template name
            <input
              maxLength={80}
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={blocked || !templateName.trim()}
            onClick={() => void action(saveTemplate, "Saving the template")}
          >
            Save draft as template
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={() => void action(() => download(current))}
          >
            Download definition
          </button>
        </div>
      )}
      {shared && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void action(() => saveTemplate(shared), "Saving the template")
          }
        >
          Save shared revision as template
        </button>
      )}
      <div className="studio-saved-controls">
        <label>
          Saved template
          <select
            value={selected}
            disabled={busy}
            onChange={(event) => {
              setSelected(event.target.value);
              show();
            }}
          >
            <option value="">Choose a template</option>
            {templates?.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={blocked || !selected}
          onClick={() =>
            void action(async () => {
              show();
              const material = await client.read(selected);
              show({
                title: material.title,
                value: material.value,
                source: { templateId: selected, origin: material.origin },
              });
            })
          }
        >
          Preview template
        </button>
      </div>
      <details className="studio-library-import">
        <summary>Import definition or table</summary>
        <label>
          Import format
          <select
            value={format}
            disabled={busy}
            onChange={(event) => {
              const value = event.target.value;
              if (
                value === "definition" ||
                value === "reelTable" ||
                value === "paytable"
              )
                setFormat(value);
              setInput("");
              show();
            }}
          >
            <option value="definition">Versioned Lines definition</option>
            <option value="reelTable">Reel stops table</option>
            <option value="paytable">Paytable</option>
          </select>
        </label>
        {table && (
          <p>
            Use CSV or paste sheet values. Columns in order:{" "}
            {tableHeaders[table].join(" · ")}.
            {current
              ? " Uses this draft’s symbol IDs."
              : " Uses the Orchard Lines starter symbol IDs."}
          </p>
        )}
        <label>
          Import text
          <textarea
            rows={4}
            maxLength={maxImportBytes}
            value={input}
            disabled={busy}
            onChange={(event) => {
              setInput(event.target.value);
              show();
            }}
          />
        </label>
        <div className="studio-saved-controls">
          <button
            type="button"
            disabled={blocked || !input.trim()}
            onClick={() => void action(() => inspect(input))}
          >
            Preview import
          </button>
          <label>
            Or choose a file
            <input
              type="file"
              accept={table ? ".csv,.tsv,.txt" : ".json"}
              disabled={blocked}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void action(async () => {
                  show();
                  if (file.size > maxImportBytes)
                    throw new Error("Choose a file of at most 256 KiB.");
                  const text = await file.text();
                  setInput(text);
                  inspect(text);
                });
              }}
            />
          </label>
        </div>
      </details>
      {preview && (
        <section className="studio-library-review" aria-label="Library preview">
          <h3>{preview.title}</h3>
          {"origin" in preview.source && <p>Source: {preview.source.origin}</p>}
          <p>{summarize(preview.value)}</p>
          <details>
            <summary>Inspect reel order and pay values</summary>
            <ol>
              {preview.value.strips.map((strip, reel) => (
                <li key={reel}>
                  {strip.slice(0, 12).join(", ")}
                  {strip.length > 12 && ` · ${strip.length - 12} more stops`}
                </li>
              ))}
            </ol>
            <p>Pays in total-wager multipliers</p>
            <ul>
              {preview.value.awards
                .slice(0, 12)
                .map(({ symbolId, count, multiplier }) => (
                  <li key={`${symbolId}:${count}`}>
                    {symbolId} · {count} matches · {multiplier}×
                  </li>
                ))}
              {preview.value.awards.length > 12 && (
                <li>{preview.value.awards.length - 12} more pays</li>
              )}
            </ul>
          </details>
          {"format" in preview.source &&
            preview.source.format !== "definition" && (
              <p>
                {preview.source.format === "reelTable"
                  ? "Replaces all five ordered strips."
                  : "Replaces all paytable entries. Pays use total-wager multipliers."}
              </p>
            )}
          <div className="studio-saved-controls">
            <label>
              New draft name
              <input
                maxLength={80}
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={blocked || dirty || !draftName.trim()}
              onClick={({ currentTarget }) =>
                void action(() =>
                  untilTurnEnds(onOpening(currentTarget), async (turn) => {
                    const title = draftName.trim();
                    const id = keyFor(`copy:${title}`, operationId);
                    const game =
                      "templateId" in preview.source
                        ? await client.fork(
                            preview.source.templateId,
                            title,
                            id,
                          )
                        : await client.importDraft(
                            title,
                            preview.value,
                            preview.source.format,
                            id,
                          );
                    await open(game, turn);
                  }),
                )
              }
            >
              {"templateId" in preview.source
                ? "Fork template"
                : "Create imported draft"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void action(() => download(preview.value))}
            >
              Download preview definition
            </button>
          </div>
          {"templateId" in preview.source && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const source = preview.source;
                if (!remove) setRemove(true);
                else if ("templateId" in source)
                  void action(async () => {
                    await client.remove(source.templateId);
                    if (closed()) return;
                    const entries = await refreshedList();
                    if (!entries) return;
                    setTemplates(entries);
                    setSelected("");
                    show();
                    setStatus("Template removed");
                  }, "Removing the template");
              }}
            >
              {remove ? "Confirm template removal" : "Remove template"}
            </button>
          )}
          {dirty && <p>Save the current draft before opening a new copy.</p>}
          {current &&
            apply &&
            (preview.base ? (
              <button
                type="button"
                disabled={blocked || preview.base !== current}
                onClick={() => {
                  const base = preview.base;
                  if (!base) return;
                  void action(() => {
                    apply(base, preview.value, "Import table");
                    show();
                    setStatus("Import applied");
                  });
                }}
              >
                Apply table to current draft
              </button>
            ) : (
              <fieldset>
                <legend>Reuse in current draft</legend>
                {libraryParts.map(({ id, label }) => (
                  <label className="studio-library-checkbox" key={id}>
                    <input
                      type="checkbox"
                      checked={parts.includes(id)}
                      onChange={(event) => {
                        setParts(
                          event.target.checked
                            ? [...parts, id]
                            : parts.filter((part) => part !== id),
                        );
                        setAdoption(undefined);
                      }}
                    />
                    {label}
                  </label>
                ))}
                {parts.includes("mix") && (
                  <p>
                    The adopted threshold uses this draft’s maximum return
                    policy.
                  </p>
                )}
                {symbolMappings.map(({ id, destinations }) => (
                  <label key={id}>
                    Map symbol {id}
                    <select
                      value={
                        destinations.find(
                          (symbol) =>
                            symbol.id ===
                            (Object.hasOwn(mapping, id) ? mapping[id] : id),
                        )?.id ?? ""
                      }
                      onChange={(event) => {
                        setMapping({ ...mapping, [id]: event.target.value });
                        setAdoption(undefined);
                      }}
                    >
                      <option value="">Choose destination symbol</option>
                      {destinations.map((symbol) => (
                        <option key={symbol.id} value={symbol.id}>
                          {symbol.name} ({symbol.id})
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <button
                  type="button"
                  disabled={blocked || !parts.length}
                  onClick={() =>
                    void action(() => {
                      setAdoption(undefined);
                      setAdoption({
                        base: current,
                        value: adoptLibraryParts(
                          current,
                          preview.value,
                          parts,
                          mapping,
                        ),
                      });
                    })
                  }
                >
                  Preview selected components
                </button>
                {adoption && (
                  <>
                    <p>{summarize(adoption.value)}</p>
                    <button
                      type="button"
                      disabled={blocked || adoption.base !== current}
                      onClick={() =>
                        void action(() => {
                          apply(
                            adoption.base,
                            adoption.value,
                            `Reuse from ${preview.title}`,
                          );
                          show();
                          setStatus("Components applied");
                        })
                      }
                    >
                      Apply selected components
                    </button>
                  </>
                )}
              </fieldset>
            ))}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
