import { compareReleaseVersions, parseReleaseSnapshot } from "./snapshot";
import type { ReleaseEntry, ReleaseSnapshot } from "./snapshot";

export interface UpdateOffer {
  readonly head: ReleaseEntry;
  readonly runtimeDigest: string;
  readonly entries: readonly ReleaseEntry[];
}

type CheckResult =
  | { kind: "checked"; offer: UpdateOffer | null }
  | { kind: "unavailable" }
  | { kind: "expired" };

export function sameUpdate(left: UpdateOffer, right: UpdateOffer) {
  return (
    left.head.sha === right.head.sha &&
    left.head.version === right.head.version &&
    left.runtimeDigest === right.runtimeDigest
  );
}

export async function checkActivatedRelease(
  running: ReleaseSnapshot,
  signal: AbortSignal,
): Promise<CheckResult> {
  const unavailable = { kind: "unavailable" } as const;
  try {
    // Session expiry here must never invoke Studio's normal auth redirect.
    const response = await fetch("/api/changelog", {
      cache: "no-store",
      signal,
    });
    if (response.status === 401) return { kind: "expired" };
    if (!response.ok) return unavailable;

    const live = parseReleaseSnapshot(await response.json());
    const head = live?.entries[0];
    const loaded = running.entries[0];
    if (!live || !head || !loaded) return unavailable;

    const matches = ({ sha, version }: ReleaseEntry, other: ReleaseEntry) =>
      sha === other.sha && version === other.version;
    if (compareReleaseVersions(head.version, loaded.version) <= 0) {
      // A rollback below the loaded version has no loaded entry in its feed.
      return running.entries.some((bundled) => matches(bundled, head))
        ? { kind: "checked", offer: null }
        : unavailable;
    }
    const anchor = live.entries.findIndex((entry) => matches(entry, loaded));
    if (anchor < 1) return unavailable;
    return {
      kind: "checked",
      offer:
        live.runtimeDigest === running.runtimeDigest
          ? null
          : {
              head,
              runtimeDigest: live.runtimeDigest,
              entries: live.entries.slice(0, anchor),
            },
    };
  } catch {
    return unavailable;
  }
}
