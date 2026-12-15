import type { ReleaseSnapshot } from "./snapshot";

const refreshKey = "_emotiona_refresh";
const markerPattern =
  /^_emotiona_refresh=v1:([a-f0-9]{40}):((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)):([a-f0-9]{64}):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function splitFragment(href: string): [string, string] {
  const index = href.indexOf("#");
  return index < 0 ? [href, ""] : [href.slice(0, index), href.slice(index)];
}

export function refreshedUrl(
  href: string,
  target: { sha: string; version: string; runtimeDigest: string },
) {
  const [address, fragment] = splitFragment(href);
  const separator = address.includes("?") ? "&" : "?";
  const marker = `v1:${target.sha}:${target.version}:${target.runtimeDigest}:${crypto.randomUUID()}`;
  return `${address}${separator}${refreshKey}=${marker}${fragment}`;
}

export function readRefreshAttempt(
  href: string,
  running: ReleaseSnapshot | null,
) {
  const [address, fragment] = splitFragment(href);
  const queryStart = address.indexOf("?");
  if (queryStart < 0) return null;

  const params = address.slice(queryStart + 1).split("&");
  // Refresh appends its marker. Preserve any other values and their original
  // encoding, including query keys used by a future game recovery route.
  // The owned marker is always the final parameter of the refreshed URL.
  const index = params.length - 1;
  const marker = params[index]?.match(markerPattern);
  if (!marker) return null;

  const [, sha, version, digest] = marker;
  const targetIndex =
    running?.entries.findIndex(
      (release) => release.sha === sha && release.version === version,
    ) ?? -1;
  const succeeded =
    targetIndex > 0 || (targetIndex === 0 && running?.runtimeDigest === digest);

  params.splice(index, 1);
  const query = params.length ? `?${params.join("&")}` : "";
  return {
    succeeded,
    cleanUrl: `${address.slice(0, queryStart)}${query}${fragment}`,
  };
}
