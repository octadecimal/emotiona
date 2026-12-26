import { Button } from "@slotbench/ui/button";
import { Panel, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import { useMemo, useState } from "react";

import type { ArchiveFileEntry } from "@emotiona/consumer";

import { formatBytes } from "./format";

import {
  Fact,
  SectionInspector,
  SectionSheet,
  useSectionChrome,
  useSectionSheet,
} from "./section-chrome";

import { ChevronRightIcon, FileIcon, ImageIcon } from "./verifier-icons";

import { KitAssetImage, useVisualKit } from "./visual-kit";

const NDJSON_PAGE_SIZE = 25;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function displayPath(path: string) {
  return path.startsWith("assets/") && path.length > 28
    ? path.slice(0, 15) + "…" + path.slice(-8)
    : path;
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
  const chrome = useSectionChrome();

  const phone = chrome?.isPhone ?? false;

  const sheet = useSectionSheet<"File">();

  const [selectedPath, setSelectedPath] = useState<string>("");

  const [page, setPage] = useState(0);

  const [prettyJson, setPrettyJson] = useState(true);

  const selectedFile =
    files.find((entry) => entry.path === selectedPath) ??
    (phone
      ? undefined
      : (files.find((entry) => entry.path === "manifest.json") ?? files[0]));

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

  const kit = useVisualKit()?.kit;

  const asset =
    isAsset && kit
      ? [...kit.assets.values()].find(
          (item) => item.path === selectedFile?.path,
        )
      : undefined;

  const uses =
    asset && kit
      ? kit.manifest.symbols

          .filter((symbol) => symbol.artwork?.assetId === asset.assetId)

          .map((symbol) => symbol.name)
      : [];

  if (asset && kit?.manifest.logo?.assetId === asset.assetId)
    uses.unshift("Game logo");

  const recordCount = ndjsonLineRanges.length;

  const recordLabel =
    recordCount === 0
      ? "0 records"
      : "Records " +
        (safePage * NDJSON_PAGE_SIZE + 1) +
        "–" +
        Math.min((safePage + 1) * NDJSON_PAGE_SIZE, recordCount) +
        " of " +
        recordCount.toLocaleString("en-US");

  const paging = (
    <div className="verifier-file-paging">
      <Button
        type="button"
        variant="secondary"
        disabled={safePage === 0}
        onClick={() => setPage(safePage - 1)}
      >
        Previous
      </Button>

      <Button
        type="button"
        variant="secondary"
        disabled={safePage + 1 >= totalPages}
        onClick={() => setPage(safePage + 1)}
      >
        Next
      </Button>
    </div>
  );

  const format = (
    <div
      role="group"
      aria-label="JSON format"
      className="ui-segments verifier-file-format"
    >
      <button
        type="button"
        aria-pressed={prettyJson}
        onClick={() => setPrettyJson(true)}
      >
        Pretty-print
      </button>

      <button
        type="button"
        aria-pressed={!prettyJson}
        onClick={() => setPrettyJson(false)}
      >
        Raw canonical
      </button>
    </div>
  );

  const details = selectedFile && (
    <>
      <h3 className="ui-heading" title={selectedFile.path}>
        {displayPath(selectedFile.path)}
      </h3>

      <dl className="verifier-insp-facts">
        {selectedFile.path === "visual-kit.json" && kit && (
          <Fact label="Visual kit">
            {kit.manifest.symbols.length} symbols · {kit.assets.size} assets
          </Fact>
        )}
        <Fact label="Size">
          {selectedFile.bytes.toLocaleString("en-US")} bytes
        </Fact>

        {!phone && isNdjson && (
          <Fact label="Records">{recordCount.toLocaleString("en-US")}</Fact>
        )}

        {asset && (
          <>
            <Fact label="Format">{asset.mimeType}</Fact>

            <Fact label="Dimensions">
              {asset.width} × {asset.height}
            </Fact>

            <Fact label="Used by">{uses.join(", ") || "—"}</Fact>
          </>
        )}
      </dl>

      <div className="verifier-file-digest">
        <div className="ui-label">SHA-256</div>

        <code className="ui-well ui-mono">{selectedFile.sha256}</code>
      </div>
    </>
  );

  const contents = isAsset ? (
    <div className="ui-well verifier-file-art">
      {asset && <KitAssetImage assetId={asset.assetId} />}
    </div>
  ) : (
    <pre
      key={selectedPath + ":" + safePage + ":" + Number(prettyJson)}
      tabIndex={0}
      className="verifier-code-block verifier-file-code"
    >
      {renderedContent}
    </pre>
  );

  return (
    <div className="verifier-section-stack verifier-files">
      <Panel>
        <div className="verifier-panel-head verifier-list-head">
          <h2 className="ui-heading">Files</h2>

          <span className="ui-label">
            {files.length} files
            <span className="verifier-desktop-only"> · SHA-256 and size</span>
          </span>
        </div>

        <div
          aria-label="Verified archive files"
          className="verifier-file-list"
          role="region"
          tabIndex={phone ? undefined : 0}
        >
          {files.map((entry) => (
            <button
              key={entry.path}

              type="button"

              className="verifier-detail-row verifier-file-row"

              aria-current={
                entry.path === selectedFile?.path &&
                (!phone || sheet.view !== null)
                  ? true
                  : undefined
              }

              title={entry.path}

              onClick={(event) => {
                setSelectedPath(entry.path);

                setPage(0);

                if (phone) sheet.open("File", event.currentTarget);
                else chrome?.openInspector();
              }}
            >
              {entry.path.startsWith("assets/") ? <ImageIcon /> : <FileIcon />}

              <span className="verifier-detail-label">
                <strong>{displayPath(entry.path)}</strong>

                <code className="ui-label ui-mono">
                  {entry.sha256.slice(0, 12)}…
                </code>
              </span>

              <span className="verifier-file-size">
                {formatBytes(entry.bytes)}
              </span>

              <ChevronRightIcon className="verifier-row-chevron" />
            </button>
          ))}
        </div>
      </Panel>

      {selectedFile && !phone && (
        <Panel className="verifier-file-contents">
          <PanelHeader>
            <h2 className="ui-heading verifier-trunc" title={selectedFile.path}>
              {displayPath(selectedFile.path)}
            </h2>

            <span className="verifier-spacer" />

            {isNdjson ? (
              <>
                <span className="ui-label">{recordLabel}</span>
                {paging}
              </>
            ) : (
              !isAsset && format
            )}
          </PanelHeader>

          <PanelBody>{contents}</PanelBody>
        </Panel>
      )}

      <SectionInspector
        tabs={["File"]}
        active="File"
        onChange={() => undefined}
      >
        {details}
      </SectionInspector>

      {phone && sheet.view && selectedFile && (
        <SectionSheet label={selectedFile.path} onClose={sheet.close}>
          {details}

          {isNdjson ? (
            <div className="verifier-vrow">
              <strong>Contents</strong>
              <span className="verifier-spacer" />
              <span className="ui-label">{recordLabel}</span>
            </div>
          ) : (
            !isAsset && format
          )}

          {contents}

          {isNdjson && paging}
        </SectionSheet>
      )}
    </div>
  );
}
