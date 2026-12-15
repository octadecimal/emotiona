import { readStampedRelease } from "./snapshot";
import { readRefreshAttempt } from "./refresh-navigation";

export const { kind: runningBuildKind, snapshot: runningRelease } =
  readStampedRelease(document);

const refreshAttempt = readRefreshAttempt(
  window.location.href,
  runningBuildKind === "release" ? runningRelease : null,
);
if (refreshAttempt) {
  window.history.replaceState(
    window.history.state,
    "",
    refreshAttempt.cleanUrl,
  );
}
export const refreshNeedsRetry = refreshAttempt?.succeeded === false;
