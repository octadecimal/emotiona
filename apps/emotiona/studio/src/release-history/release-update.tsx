import { Button } from "@slotbench/ui/button";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { checkActivatedRelease, sameUpdate } from "./activated-release";
import type { UpdateOffer } from "./activated-release";
import { refreshedUrl } from "./refresh-navigation";
import { ReleaseList } from "./release-list";
import {
  refreshNeedsRetry,
  runningBuildKind,
  runningRelease,
} from "./running-release";
import type { ReleaseSnapshot } from "./snapshot";

const POLL_INTERVAL = 180_000;
const REQUEST_TIMEOUT = 10_000;
const staleMessage =
  "The refresh did not load the checked release. Check for the update and try again.";
const checkFailed = "Could not verify the update. Try again.";

interface PendingCheck {
  controller: AbortController;
  timeout: number;
  confirmation: boolean;
}

export function ReleaseUpdate({ safe }: { safe: boolean }) {
  if (runningBuildKind === "release" && runningRelease) {
    return <ReleaseUpdateController safe={safe} running={runningRelease} />;
  }
  return refreshNeedsRetry ? (
    <p className="release-update-notice" role="status">
      The refresh could not verify the loaded build. Open Emotiona again when
      you are ready.
    </p>
  ) : null;
}

function ReleaseUpdateController({
  safe,
  running,
}: {
  safe: boolean;
  running: ReleaseSnapshot;
}) {
  const canRefresh = useRef(safe);
  const check = useRef<(expected?: UpdateOffer) => void>(() => {});
  const cancelConfirmation = useRef(() => {});
  const refreshButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [stale, setStale] = useState(refreshNeedsRetry);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState("");

  useLayoutEffect(() => {
    canRefresh.current = safe;
    if (!safe) cancelConfirmation.current();
  }, [safe]);

  useEffect(() => {
    let pending: PendingCheck | undefined;
    let interval: number | undefined;
    let navigationTimeout: number | undefined;
    let displayedOffer: UpdateOffer | null = null;
    let stopped = false;
    let leaving = false;

    function cancel() {
      if (!pending) return;
      window.clearTimeout(pending.timeout);
      pending.controller.abort();
      const { confirmation } = pending;
      pending = undefined;
      if (confirmation && !stopped) {
        setFeedback(checkFailed);
        setChecking(false);
      }
    }

    function start(expected?: UpdateOffer) {
      if (
        stopped ||
        leaving ||
        document.visibilityState !== "visible" ||
        (expected && (!canRefresh.current || pending?.confirmation))
      )
        return;
      if (pending && !expected) return;
      cancel();
      if (expected) {
        setChecking(true);
        setFeedback("Checking for the latest release…");
      }

      const controller = new AbortController();
      const timeout = window.setTimeout(cancel, REQUEST_TIMEOUT);
      const request = { controller, timeout, confirmation: Boolean(expected) };
      pending = request;
      void checkActivatedRelease(running, controller.signal).then((result) => {
        if (pending !== request || stopped) return;
        pending = undefined;
        window.clearTimeout(timeout);
        if (expected) setChecking(false);
        if (result.kind === "unavailable") {
          if (expected) setFeedback(checkFailed);
          return;
        }
        if (result.kind === "expired") {
          stopped = true;
          window.clearInterval(interval);
          setOffer(null);
          setStale(false);
          setFeedback("");
          return;
        }

        const nextOffer = result.offer;
        if (!nextOffer) {
          displayedOffer = null;
          setOffer(null);
          setStale(false);
          setFeedback("");
          return;
        }
        if (displayedOffer && !sameUpdate(displayedOffer, nextOffer)) {
          setFeedback(
            `The latest release is now v${nextOffer.head.version}. Review the changes before refreshing.`,
          );
        }
        displayedOffer = nextOffer;
        setOffer(nextOffer);
        if (!expected || !sameUpdate(nextOffer, expected)) return;
        if (!canRefresh.current || document.visibilityState !== "visible") {
          setFeedback("Refresh when you have returned to Studio home.");
          return;
        }

        try {
          const { sha, version } = nextOffer.head;
          leaving = true;
          setChecking(true);
          setFeedback("Opening the updated Emotiona…");
          window.location.replace(
            refreshedUrl(window.location.href, {
              sha,
              version,
              runtimeDigest: nextOffer.runtimeDigest,
            }),
          );
          navigationTimeout = window.setTimeout(
            interruptedNavigation,
            REQUEST_TIMEOUT,
          );
        } catch {
          leaving = false;
          setChecking(false);
          setFeedback("Could not open the updated page. Try again.");
        }
      });
    }

    const poll = () => start();
    function interruptedNavigation() {
      leaving = false;
      setChecking(false);
      setFeedback("The previous refresh was interrupted. Try again.");
    }
    function onPageHide() {
      window.clearInterval(interval);
      window.clearTimeout(navigationTimeout);
      cancel();
    }
    function onVisibility() {
      window.clearInterval(interval);
      if (stopped) return;
      if (document.visibilityState !== "visible") {
        cancel();
        return;
      }
      interval = window.setInterval(poll, POLL_INTERVAL);
      poll();
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted && leaving) {
        interruptedNavigation();
      }
      onVisibility();
    }

    check.current = start;
    cancelConfirmation.current = () => {
      if (pending?.confirmation) cancel();
    };
    queueMicrotask(onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", poll);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", poll);
    window.addEventListener("offline", cancel);
    return () => {
      stopped = true;
      onPageHide();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", poll);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", poll);
      window.removeEventListener("offline", cancel);
    };
  }, [running]);

  const deferred = offer && !safe;
  if (!offer || !safe) {
    return (
      <div role="status">
        {deferred && (
          <p className="release-update-notice">
            An update is available. You can refresh after returning to Studio
            home.
          </p>
        )}
        {!offer && stale && (
          <div className="release-update-notice">
            <p>{staleMessage}</p>
            <Button
              className="button-quiet"
              type="button"
              onClick={() => check.current()}
            >
              Check for update
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <AlertDialog.Root open>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          className="dialog-card changelog-dialog release-update-dialog"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            previousFocus.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            refreshButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            previousFocus.current?.focus();
          }}
        >
          <div className="release-update-header">
            <AlertDialog.Title className="dialog-title">
              Update available
            </AlertDialog.Title>
            <AlertDialog.Description className="dialog-description">
              Refresh Emotiona to load these changes.
            </AlertDialog.Description>
            <p className="release-update-feedback" role="status">
              {feedback || (stale ? staleMessage : "")}
            </p>
          </div>
          <ReleaseList entries={offer.entries} />
          <div className="release-update-actions">
            <Button
              ref={refreshButton}
              variant="primary"
              type="button"
              aria-disabled={checking}
              onClick={() => {
                if (!checking) check.current(offer);
              }}
            >
              Refresh Emotiona
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
