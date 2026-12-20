import { Component, Suspense, lazy, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import type { OnDemand } from "../model/registry";

class ErrorBoundary extends Component<
  { readonly failure: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.failure : this.props.children;
  }
}

/**
 * Renders a view that loads on demand. A failure stays inside, so the open game
 * and its Save control survive it.
 */
export function LazyBoundary<Props>({
  view,
  loading,
  failure,
  children,
}: {
  view: OnDemand<ComponentType<Props>>;
  loading: ReactNode;
  failure: (retry: () => void) => ReactNode;
  children: (View: ComponentType<Props>) => ReactNode;
}) {
  function start(id: number) {
    // A loaded view renders at once. React remembers a rejected lazy component,
    // so every attempt gets its own.
    const View: ComponentType<Props> =
      view.loaded() ?? lazy(async () => ({ default: await view.load() }));
    return { id, View };
  }
  const [attempt, setAttempt] = useState(() => start(0));
  return (
    <ErrorBoundary
      key={attempt.id}
      failure={failure(() => setAttempt(({ id }) => start(id + 1)))}
    >
      <Suspense fallback={loading}>{children(attempt.View)}</Suspense>
    </ErrorBoundary>
  );
}

export function ViewLoading({ name }: { name: string }) {
  return (
    <p className="studio-view-loading" role="status">
      Loading {name}…
    </p>
  );
}

export function ViewFailure({ retry }: { retry: () => void }) {
  return (
    <div className="studio-view-failure">
      <div className="studio-view-failure-message">
        <span className="ui-status" data-status="failed" aria-hidden="true" />
        <p role="alert">
          This part of Studio couldn&apos;t load. Save your game, then reload.
        </p>
      </div>
      <div className="studio-view-failure-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={retry}
        >
          Try again
        </button>
        <button
          type="button"
          className="button"
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    </div>
  );
}
