import { isOnDemand } from "../../model/registry";
import type { StudioView } from "../../model/registry";
import { LazyBoundary, ViewFailure, ViewLoading } from "../lazy-boundary";
import { preload } from "../on-demand";

/** Renders a view, behind its own boundary when its code loads on demand. */
export function ViewSlot<Props extends object>({
  view,
  name,
  props,
  onRetry,
}: {
  view: StudioView<Props>;
  name: string;
  props: Props;
  /** Moves focus off Try again, which goes away. */
  onRetry: () => void;
}) {
  if (!isOnDemand(view)) {
    const View = view;
    return <View {...props} />;
  }
  return (
    <LazyBoundary
      view={view}
      loading={<ViewLoading name={name} />}
      failure={(retry) => (
        <ViewFailure
          retry={() => {
            onRetry();
            retry();
          }}
        />
      )}
    >
      {(View) => <View {...props} />}
    </LazyBoundary>
  );
}

/** Starts loading a view when the member points at or focuses its button. */
export function preloadOnIntent<Props>(view: StudioView<Props> | undefined) {
  if (!view || !isOnDemand(view)) return undefined;
  const load = () => void preload(view);
  return { onPointerEnter: load, onFocus: load };
}
