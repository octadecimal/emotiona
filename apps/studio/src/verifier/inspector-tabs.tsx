import { useMemo, useState } from "react";
import {
  computePoolStats,
  getArchiveDimensions,
  getArchiveLayout,
  type ArchiveFileEntry,
  type PoolStats,
  type VerifiedArchive,
} from "@emotiona/consumer";
import {
  formatBytes,
  formatNumberMultiplier,
  formatShareFraction,
  formatSharePercentExact,
  formatWagerMultiplier,
} from "./format";
import { OfflinePlaytest } from "./offline-playtest";
import { RoundReplay } from "./round-replay";
import {
  KitAssetImage,
  useVisualKit,
  VisualKitCard,
  VisualKitProvider,
} from "./visual-kit";

export type InspectorTabId = "overview" | "playtest" | "replay" | "files";

export interface InspectorTabsProps {
  readonly archive: VerifiedArchive | null;
}

const TABS: readonly { readonly id: InspectorTabId; readonly label: string }[] =
  [
    { id: "overview", label: "Overview & Pool" },
    { id: "playtest", label: "Offline Playtest" },
    { id: "replay", label: "Round Replay" },
    { id: "files", label: "Archive Files" },
  ];

const NDJSON_PAGE_SIZE = 25;
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** What a `visual-kit.json` or `assets/` file holds, from the verified kit. */
function VisualKitFileDetails({ path }: { readonly path: string }) {
  const kit = useVisualKit()?.kit;
  if (!kit) return null;
  const { logo, symbols } = kit.manifest;
  if (path === "visual-kit.json")
    return (
      <p className="verifier-file-viewer-meta">
        {plural(symbols.length, "symbol")} · {plural(kit.assets.size, "asset")}
      </p>
    );
  const asset = [...kit.assets.values()].find((item) => item.path === path);
  if (!asset) return null;
  const uses = symbols
    .filter(({ artwork }) => artwork?.assetId === asset.assetId)
    .map(({ name }) => name);
  if (logo?.assetId === asset.assetId) uses.unshift("Game logo");
  return (
    <>
      <dl className="verifier-meta-grid verifier-asset-meta">
        <div>
          <dt>Format</dt>
          <dd>{asset.mimeType}</dd>
        </div>
        <div>
          <dt>Dimensions</dt>
          <dd>
            {asset.width} × {asset.height}
          </dd>
        </div>
        <div>
          <dt>Used by</dt>
          <dd>{uses.join(", ")}</dd>
        </div>
      </dl>
      <KitAssetImage assetId={asset.assetId} />
    </>
  );
}

export function OverviewPanel({
  archive,
  stats,
  onInspectPayout,
}: {
  readonly archive: VerifiedArchive;
  readonly stats: PoolStats;
  readonly onInspectPayout: (payout: bigint) => void;
}) {
  const dimensions = getArchiveDimensions(archive);
  const layout = getArchiveLayout(archive);

  return (
    <div className="verifier-overview">
      <div className="verifier-section-card">
        <h3>Game &amp; Archive Metadata</h3>
        <dl className="verifier-meta-grid">
          <div>
            <dt>Archive Version</dt>
            <dd>v{archive.version}</dd>
          </div>
          <div>
            <dt>Archive Kind</dt>
            <dd>
              {archive.kind === "v1-illustrative"
                ? "v1 Illustrative"
                : archive.packageKind === "development"
                  ? "Development Run Package"
                  : "Verified Run Package"}
            </dd>
          </div>
          <div>
            <dt>Evaluator</dt>
            <dd>
              {archive.kind === "v1-illustrative"
                ? `v${archive.snapshot.evaluatorVersion} (classic)`
                : `v${archive.math.evaluatorVersion} · ${archive.math.tag}`}
            </dd>
          </div>
          <div>
            <dt>Grid Dimensions</dt>
            <dd>
              {dimensions.reels} × {dimensions.rows}
              {layout !== undefined
                ? ` (heights [${layout.heights.join(", ")}]${layout.inactive.length > 0 ? `, ${layout.inactive.length} masked` : ""})`
                : ""}
            </dd>
          </div>
          {archive.kind === "run-package" && (
            <>
              <div>
                <dt>Retention Policy</dt>
                <dd>{archive.settings.retentionPolicy}</dd>
              </div>
              <div>
                <dt>Origin Run ID</dt>
                <dd className="verifier-mono-break">{archive.origin.runId}</dd>
              </div>
              {archive.origin.revisionId !== null && (
                <div>
                  <dt>Revision ID</dt>
                  <dd className="verifier-mono-break">
                    {archive.origin.revisionId}
                  </dd>
                </div>
              )}
              <div>
                <dt>Supplements</dt>
                <dd>
                  {[
                    archive.supplements.mathReport ? "math-report.json" : null,
                    archive.supplements.replayEvidence
                      ? "replay-evidence.json"
                      : null,
                    archive.visualKit
                      ? `visual-kit.json (${plural(archive.visualKit.assets.size, "asset")})`
                      : null,
                  ]
                    .filter((item): item is string => item !== null)
                    .join(", ") || "None"}
                </dd>
              </div>
            </>
          )}
        </dl>

        {archive.kind === "run-package" && (
          <div className="verifier-capabilities-row">
            <span className="verifier-capabilities-label">
              Required Event Capabilities:
            </span>
            {archive.requiredEventCapabilities.length > 0 ? (
              <div className="verifier-pill-list">
                {archive.requiredEventCapabilities.map((cap) => (
                  <span key={cap} className="verifier-pill is-accent">
                    {cap}
                  </span>
                ))}
              </div>
            ) : (
              <span className="verifier-muted-inline">
                Core lines (no extended capabilities)
              </span>
            )}
          </div>
        )}
      </div>

      <VisualKitCard />

      <div className="verifier-metrics-strip" aria-label="Exact pool math">
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">Exact RTP</span>
          <strong className="verifier-metric-value">
            {formatSharePercentExact(stats.rtp, 4)}
          </strong>
          <span
            className="verifier-metric-sub verifier-mono-break"
            title={`${stats.rtp.numerator.toString()}/${stats.rtp.denominator.toString()}`}
          >
            {formatShareFraction(stats.rtp)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">Exact Hit Rate</span>
          <strong className="verifier-metric-value">
            {formatSharePercentExact(stats.hitRate, 4)}
          </strong>
          <span
            className="verifier-metric-sub verifier-mono-break"
            title={`${stats.hitRate.numerator.toString()}/${stats.hitRate.denominator.toString()}`}
          >
            {formatShareFraction(stats.hitRate)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">
            Volatility Index (1.96σ)
          </span>
          <strong className="verifier-metric-value">
            {stats.volatilityIndex.toFixed(3)}
          </strong>
          <span className="verifier-metric-sub">
            SD {stats.standardDeviation.toFixed(3)} · CV{" "}
            {stats.coefficientOfVariation.toFixed(3)}
          </span>
        </div>
        <div className="verifier-metric-card">
          <span className="verifier-metric-label">
            Pool Size &amp; Max Payout
          </span>
          <strong className="verifier-metric-value">
            {formatWagerMultiplier(stats.maxPayout)}
          </strong>
          <span className="verifier-metric-sub">
            {stats.roundCount} rounds · {stats.eventCount} events
          </span>
        </div>
      </div>

      <div className="verifier-two-col">
        <div className="verifier-section-card">
          <h3>Payout Bands</h3>
          <div className="verifier-bands-list">
            {stats.payoutBands.map((band) => (
              <div key={band.id} className="verifier-band-row">
                <span className="verifier-band-label">{band.label}</span>
                <div className="verifier-band-track" aria-hidden="true">
                  <div
                    className="verifier-band-fill"
                    style={{
                      width: `${Math.min(100, band.probabilityNumber * 100)}%`,
                    }}
                  />
                </div>
                <span className="verifier-band-pct">
                  {formatSharePercentExact(band.probability, 2)}
                </span>
                <span className="verifier-band-count">{band.roundCount}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="verifier-section-card">
          <h3>Maximum Return &amp; Coverage</h3>
          {archive.kind === "run-package" && archive.maximumReturn ? (
            <dl className="verifier-meta-grid">
              <div>
                <dt>Policy</dt>
                <dd>{archive.maximumReturn.policy.kind}</dd>
              </div>
              <div>
                <dt>At or Above Limit</dt>
                <dd>{archive.maximumReturn.atOrAboveLimit}</dd>
              </div>
              <div>
                <dt>Over Limit / Clipped / Excluded</dt>
                <dd>
                  {archive.maximumReturn.overLimit} /{" "}
                  {archive.maximumReturn.clipped} /{" "}
                  {archive.maximumReturn.excluded}
                </dd>
              </div>
              <div>
                <dt>Raw / Credited Maximum</dt>
                <dd>
                  {archive.maximumReturn.rawMaximum !== null
                    ? formatWagerMultiplier(archive.maximumReturn.rawMaximum)
                    : "—"}
                  {" / "}
                  {archive.maximumReturn.creditedMaximum !== null
                    ? formatWagerMultiplier(
                        archive.maximumReturn.creditedMaximum,
                      )
                    : "—"}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="verifier-muted-block">
              Cap hit rate: {formatSharePercentExact(stats.capHitRate, 2)} ·
              Feature entry rate:{" "}
              {formatSharePercentExact(stats.featureEntryRate, 2)}
            </p>
          )}

          {archive.kind === "run-package" && (
            <div className="verifier-shortfalls-box">
              <h4>Seed Shortfalls</h4>
              {archive.seedShortfalls.length === 0 ? (
                <p className="verifier-shortfalls-ok">
                  None — all configured diversity &amp; seed targets were met.
                </p>
              ) : (
                <div className="verifier-table-scroll">
                  <table className="verifier-table">
                    <thead>
                      <tr>
                        <th>Scope</th>
                        <th>Range</th>
                        <th>Required</th>
                        <th>Actual</th>
                      </tr>
                    </thead>
                    <tbody>
                      {archive.seedShortfalls.map((sf, idx) => (
                        <tr key={`${sf.scope}-${idx}`}>
                          <td>{sf.scope}</td>
                          <td>
                            {formatWagerMultiplier(sf.lower)}–
                            {formatWagerMultiplier(sf.upper)}
                          </td>
                          <td>{sf.required.toString()}</td>
                          <td>{sf.actual.toString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="verifier-section-card">
        <h3>Payout Distribution ({stats.payoutTable.length} buckets)</h3>
        <div className="verifier-table-scroll">
          <table className="verifier-table">
            <thead>
              <tr>
                <th>Payout</th>
                <th>Probability (%)</th>
                <th>Exact Share</th>
                <th>Rounds</th>
                <th>Replay</th>
              </tr>
            </thead>
            <tbody>
              {stats.payoutTable.map((entry) => (
                <tr key={entry.payout.toString()}>
                  <td>{formatNumberMultiplier(entry.multiplier)}</td>
                  <td>{formatSharePercentExact(entry.probability, 4)}</td>
                  <td
                    className="verifier-mono-break"
                    title={`${entry.probability.numerator.toString()}/${entry.probability.denominator.toString()}`}
                  >
                    {formatShareFraction(entry.probability)}
                  </td>
                  <td>{entry.roundCount}</td>
                  <td>
                    <button
                      type="button"
                      className="button button-secondary verifier-table-action"
                      onClick={() => onInspectPayout(entry.payout)}
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface NdjsonLineRange {
  readonly start: number;
  readonly end: number;
}

function indexNdjsonLines(bytes: Uint8Array): readonly NdjsonLineRange[] {
  const ranges: NdjsonLineRange[] = [];
  let lineStart = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x0a) {
      if (i > lineStart) {
        ranges.push({ start: lineStart, end: i });
      }
      lineStart = i + 1;
    }
  }
  if (lineStart < bytes.length) {
    ranges.push({ start: lineStart, end: bytes.length });
  }
  return ranges;
}

export function ArchiveFilesPanel({
  files,
}: {
  readonly files: readonly ArchiveFileEntry[];
}) {
  const [selectedPath, setSelectedPath] = useState<string>(
    files[0]?.path ?? "",
  );
  const [page, setPage] = useState(0);
  const [prettyJson, setPrettyJson] = useState(true);

  const selectedFile =
    files.find((entry) => entry.path === selectedPath) ?? files[0];

  const isNdjson = selectedFile?.path.endsWith(".ndjson") ?? false;
  const isAsset = selectedFile?.path.startsWith("assets/") ?? false;

  const decodedText = useMemo(() => {
    if (!selectedFile || isNdjson || isAsset) return "";
    return utf8Decoder.decode(selectedFile.rawBytes);
  }, [selectedFile, isNdjson, isAsset]);

  const ndjsonLineRanges = useMemo(() => {
    if (!selectedFile || !isNdjson) return [];
    return indexNdjsonLines(selectedFile.rawBytes);
  }, [selectedFile, isNdjson]);

  const totalPages = Math.max(
    1,
    Math.ceil(ndjsonLineRanges.length / NDJSON_PAGE_SIZE),
  );
  const safePage = Math.min(page, totalPages - 1);

  const renderedContent = useMemo(() => {
    if (!selectedFile) return "";
    if (isNdjson) {
      if (ndjsonLineRanges.length === 0) return "";
      const start = safePage * NDJSON_PAGE_SIZE;
      const slice = ndjsonLineRanges.slice(start, start + NDJSON_PAGE_SIZE);
      return slice
        .map(
          (range, idx) =>
            `${start + idx + 1}: ${utf8Decoder.decode(selectedFile.rawBytes.subarray(range.start, range.end))}`,
        )
        .join("\n");
    }
    if (!prettyJson) return decodedText;
    try {
      return JSON.stringify(JSON.parse(decodedText) as unknown, null, 2);
    } catch {
      return decodedText;
    }
  }, [
    selectedFile,
    isNdjson,
    safePage,
    ndjsonLineRanges,
    prettyJson,
    decodedText,
  ]);

  return (
    <div className="verifier-files">
      <div className="verifier-files-list" aria-label="Verified archive files">
        {files.map((entry) => {
          const active = entry.path === selectedFile?.path;
          return (
            <button
              key={entry.path}
              type="button"
              className={`verifier-file-item${active ? " is-active" : ""}`}
              onClick={() => {
                setSelectedPath(entry.path);
                setPage(0);
              }}
              aria-current={active ? "true" : undefined}
            >
              <div className="verifier-file-item-top">
                <strong>{entry.path}</strong>
                <span>{formatBytes(entry.bytes)}</span>
              </div>
              <code className="verifier-file-sha">{entry.sha256}</code>
            </button>
          );
        })}
      </div>

      {selectedFile && (
        <div className="verifier-file-viewer">
          <div className="verifier-file-viewer-head">
            <div>
              <h3>{selectedFile.path}</h3>
              <p className="verifier-file-viewer-meta">
                {selectedFile.bytes.toLocaleString("en-US")} bytes · SHA-256{" "}
                <code>{selectedFile.sha256}</code>
              </p>
            </div>
            <div className="verifier-file-viewer-controls">
              {isAsset ? null : isNdjson ? (
                <>
                  <span className="verifier-file-page-info">
                    {ndjsonLineRanges.length === 0
                      ? "0 records"
                      : `Records ${safePage * NDJSON_PAGE_SIZE + 1}–${Math.min(
                          (safePage + 1) * NDJSON_PAGE_SIZE,
                          ndjsonLineRanges.length,
                        )} of ${ndjsonLineRanges.length}`}
                  </span>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={safePage <= 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={safePage + 1 >= totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(totalPages - 1, p + 1))
                    }
                  >
                    Next
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setPrettyJson((prev) => !prev)}
                >
                  {prettyJson ? "Show raw canonical" : "Pretty-print JSON"}
                </button>
              )}
            </div>
          </div>
          <VisualKitFileDetails path={selectedFile.path} />
          {!isAsset && (
            <pre className="verifier-code-block verifier-file-code">
              {renderedContent}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function InspectorTabs({ archive }: InspectorTabsProps) {
  const [activeTab, setActiveTab] = useState<InspectorTabId>("overview");
  const [selectedPoolIndex, setSelectedPoolIndex] = useState(0);

  const stats = useMemo(
    () => (archive !== null ? computePoolStats(archive) : null),
    [archive],
  );

  function jumpToReplay(poolIndex: number): void {
    setSelectedPoolIndex(poolIndex);
    setActiveTab("replay");
  }

  function jumpToPayout(payout: bigint): void {
    if (!archive) return;
    const index =
      archive.kind === "v1-illustrative"
        ? archive.pool.findIndex((row) => row.grossReturn === payout)
        : archive.pool.findIndex((row) => row.payout === payout);
    jumpToReplay(index >= 0 ? index : 0);
  }

  return (
    <section
      className="verifier-workspace"
      aria-label="Archive inspection workspace"
    >
      <div
        className="verifier-tablist"
        role="tablist"
        aria-label="Verifier views"
      >
        {TABS.map((tab) => {
          const disabled = archive === null;
          const selected = !disabled && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`verifier-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`verifier-panel-${tab.id}`}
              disabled={disabled}
              className={`verifier-tab${selected ? " is-selected" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {archive === null || stats === null ? (
        <div
          className="verifier-tab-disabled-note"
          role="tabpanel"
          aria-label="Workspace unavailable"
        >
          <p>
            Overview, Offline Playtest, Round Replay, and Archive Files are
            disabled because this archive did not pass offline verification.
            Review the failed verification stage above or load a valid `.tar`
            archive.
          </p>
        </div>
      ) : (
        <VisualKitProvider
          visualKit={
            archive.kind === "run-package" ? archive.visualKit : undefined
          }
        >
          {activeTab === "overview" && (
            <div
              id="verifier-panel-overview"
              role="tabpanel"
              aria-labelledby="verifier-tab-overview"
              className="verifier-tabpanel"
            >
              <OverviewPanel
                archive={archive}
                stats={stats}
                onInspectPayout={jumpToPayout}
              />
            </div>
          )}
          <div
            id="verifier-panel-playtest"
            role="tabpanel"
            aria-labelledby="verifier-tab-playtest"
            className="verifier-tabpanel"
            hidden={activeTab !== "playtest"}
          >
            <OfflinePlaytest
              archive={archive}
              stats={stats}
              onInspectRound={jumpToReplay}
              visible={activeTab === "playtest"}
            />
          </div>
          {activeTab === "replay" && (
            <div
              id="verifier-panel-replay"
              role="tabpanel"
              aria-labelledby="verifier-tab-replay"
              className="verifier-tabpanel"
            >
              <RoundReplay
                archive={archive}
                selectedPoolIndex={selectedPoolIndex}
                onSelectPoolIndex={setSelectedPoolIndex}
              />
            </div>
          )}
          {activeTab === "files" && (
            <div
              id="verifier-panel-files"
              role="tabpanel"
              aria-labelledby="verifier-tab-files"
              className="verifier-tabpanel"
            >
              <ArchiveFilesPanel files={archive.files} />
            </div>
          )}
        </VisualKitProvider>
      )}
    </section>
  );
}
