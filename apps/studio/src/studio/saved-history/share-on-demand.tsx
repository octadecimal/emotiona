import { useEffect, useRef } from "react";
import type { ComponentProps, ReactNode } from "react";
import { Skeleton } from "../../stage-kit/skeleton";
import { LazyBoundary } from "../lazy-boundary";
import { onDemand, preloadWhenIdle } from "../on-demand";
import type { ShareDialog } from "./share-dialog";
import { ShareFrame } from "./share-frame";

export const shareDialog = onDemand(
  async () => (await import("./share-dialog")).ShareDialog,
);

/** Fetches the dialog once a game is open, so Share usually opens at once. */
export function usePreloadShareDialog() {
  useEffect(() => preloadWhenIdle([shareDialog]), []);
}

/** The Share dialog, whose code stays out of Studio's first load. */
export function ShareDialogOnDemand(props: ComponentProps<typeof ShareDialog>) {
  const content = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  function frame(body: ReactNode, retry?: () => void) {
    return (
      <ShareFrame
        content={content}
        heading={`Share “${props.title}”`}
        onClose={() => {
          closed.current = true;
          props.onClose();
        }}
        restoreFocus={() => {
          // The loaded dialog takes focus when it replaces this one.
          if (closed.current) props.restoreFocus();
        }}
      >
        <div className="studio-share-body">{body}</div>
        <div className="ui-dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              closed.current = true;
              props.onClose();
            }}
          >
            Cancel
          </button>
          {retry && (
            <button
              type="button"
              className="button button-primary"
              onClick={retry}
            >
              Try again
            </button>
          )}
        </div>
      </ShareFrame>
    );
  }
  return (
    <LazyBoundary
      view={shareDialog}
      loading={frame(<Skeleton rows={4} label="Loading Share" />)}
      failure={(retry) =>
        frame(
          <p className="studio-share-error" role="alert">
            Sharing couldn’t load. Check your connection, then try again.
          </p>,
          retry,
        )
      }
    >
      {(View) => <View {...props} />}
    </LazyBoundary>
  );
}
