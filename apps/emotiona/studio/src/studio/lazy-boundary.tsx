import { Component, Suspense, lazy, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import type { OnDemand } from "../model/registry";
import { ErrorState } from "@slotbench/ui/error-state";
import { Skeleton } from "@slotbench/ui/skeleton";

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
    <Skeleton
      className="studio-view-loading"
      label={`Loading ${name}…`}
      rows={3}
    />
  );
}

export function ViewFailure({ retry }: { retry: () => void }) {
  return (
    <ErrorState
      className="studio-view-failure"
      title="This part of Studio couldn't load. Save your game, then reload."
      onRetry={retry}
      actions={
        <button
          type="button"
          className="button"
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      }
    />
  );
}
