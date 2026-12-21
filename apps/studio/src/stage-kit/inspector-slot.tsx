import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Stage } from "../model/registry";

export type StageInspectorWidth = "default" | "narrow";

export interface StageInspectorMetadata {
  readonly title?: string | undefined;
  readonly width: StageInspectorWidth;
}

export interface StageInspectorProps {
  readonly title?: string;
  readonly width?: StageInspectorWidth;
  readonly children: ReactNode;
}

interface StageInspectorHostStore {
  readonly hosts: Readonly<Partial<Record<Stage, HTMLDivElement | null>>>;
  readonly registerInstance: (
    stage: Stage,
    instanceId: symbol,
    metadata: StageInspectorMetadata,
  ) => void;
  readonly unregisterInstance: (stage: Stage, instanceId: symbol) => void;
  readonly openInspector: () => void;
  readonly closeInspector: () => void;
}

interface StageInspectorScopeValue {
  readonly stageId: Stage | undefined;
  readonly active: boolean;
  readonly openInspector: () => void;
  readonly closeInspector: () => void;
  readonly recoveryActions?: ReactNode;
}

const StageInspectorHostContext = createContext<StageInspectorHostStore | null>(
  null,
);

const StageInspectorScopeContext = createContext<StageInspectorScopeValue>({
  stageId: undefined,
  active: false,
  openInspector: () => undefined,
  closeInspector: () => undefined,
});

export function useStageInspector(): StageInspectorScopeValue {
  return useContext(StageInspectorScopeContext);
}

const noop = () => undefined;

export function useStageInspectorHost(
  openInspector: () => void,
  closeInspector: () => void = noop,
) {
  const [hosts, setHosts] = useState<
    Readonly<Partial<Record<Stage, HTMLDivElement | null>>>
  >({});
  const instancesRef = useRef<Map<Stage, Map<symbol, StageInspectorMetadata>>>(
    new Map(),
  );
  const [metadataByStage, setMetadataByStage] = useState<
    Readonly<Partial<Record<Stage, StageInspectorMetadata>>>
  >({});

  const publishStageMetadata = useCallback((stage: Stage) => {
    const entries = instancesRef.current.get(stage);
    const first = entries ? entries.values().next().value : undefined;
    setMetadataByStage((previous) => {
      const current = previous[stage];
      if (
        current?.title === first?.title &&
        current?.width === first?.width &&
        Boolean(current) === Boolean(first)
      ) {
        return previous;
      }
      const next = { ...previous };
      if (first) {
        next[stage] = first;
      } else {
        delete next[stage];
      }
      return next;
    });
  }, []);

  const registerInstance = useCallback(
    (stage: Stage, instanceId: symbol, metadata: StageInspectorMetadata) => {
      let stageMap = instancesRef.current.get(stage);
      if (!stageMap) {
        stageMap = new Map();
        instancesRef.current.set(stage, stageMap);
      }
      if (!stageMap.has(instanceId) && stageMap.size > 0) {
        throw new Error(
          `Duplicate <StageInspector> mounted for stage "${stage}". Only one <StageInspector> may be mounted per stage.`,
        );
      }
      stageMap.set(instanceId, metadata);
      publishStageMetadata(stage);
    },
    [publishStageMetadata],
  );

  const unregisterInstance = useCallback(
    (stage: Stage, instanceId: symbol) => {
      const stageMap = instancesRef.current.get(stage);
      if (!stageMap) return;
      stageMap.delete(instanceId);
      if (stageMap.size === 0) {
        instancesRef.current.delete(stage);
      }
      publishStageMetadata(stage);
    },
    [publishStageMetadata],
  );

  const setStageHost = useCallback(
    (stage: Stage, element: HTMLDivElement | null) => {
      setHosts((previous) => {
        if (previous[stage] === element) return previous;
        return { ...previous, [stage]: element };
      });
    },
    [],
  );

  const store = useMemo<StageInspectorHostStore>(
    () => ({
      hosts,
      registerInstance,
      unregisterInstance,
      openInspector,
      closeInspector,
    }),
    [
      hosts,
      registerInstance,
      unregisterInstance,
      openInspector,
      closeInspector,
    ],
  );

  return {
    store,
    metadataByStage,
    setStageHost,
  };
}

export function StageInspectorHostProvider({
  store,
  children,
}: {
  store: StageInspectorHostStore;
  children: ReactNode;
}) {
  return (
    <StageInspectorHostContext.Provider value={store}>
      {children}
    </StageInspectorHostContext.Provider>
  );
}

export function StageInspectorScopeProvider({
  stageId,
  active,
  openInspector,
  closeInspector = noop,
  recoveryActions,
  children,
}: {
  stageId: Stage;
  active: boolean;
  openInspector: () => void;
  closeInspector?: () => void;
  recoveryActions?: ReactNode;
  children: ReactNode;
}) {
  const value = useMemo<StageInspectorScopeValue>(
    () => ({ stageId, active, openInspector, closeInspector, recoveryActions }),
    [stageId, active, openInspector, closeInspector, recoveryActions],
  );
  return (
    <StageInspectorScopeContext.Provider value={value}>
      {children}
    </StageInspectorScopeContext.Provider>
  );
}

function StageInspectorHostSlot({
  stageId,
  visible,
  setStageHost,
}: {
  stageId: Stage;
  visible: boolean;
  setStageHost: (stage: Stage, element: HTMLDivElement | null) => void;
}) {
  const hostRef = useCallback(
    (element: HTMLDivElement | null) => {
      setStageHost(stageId, element);
    },
    [setStageHost, stageId],
  );
  return (
    <div
      data-inspector-stage={stageId}
      hidden={!visible}
      inert={!visible}
      ref={hostRef}
    />
  );
}

export function StageInspectorPortalHosts({
  stages,
  activeStage,
  available,
  setStageHost,
}: {
  stages: readonly Stage[];
  activeStage: Stage | undefined;
  available: boolean;
  setStageHost: (stage: Stage, element: HTMLDivElement | null) => void;
}) {
  return (
    <>
      {stages.map((id) => (
        <StageInspectorHostSlot
          key={id}
          stageId={id}
          visible={available && id === activeStage}
          setStageHost={setStageHost}
        />
      ))}
    </>
  );
}

export function StageInspector({
  title,
  width = "default",
  children,
}: StageInspectorProps) {
  const host = useContext(StageInspectorHostContext);
  const { stageId } = useContext(StageInspectorScopeContext);
  const instanceIdRef = useRef<symbol | null>(null);
  instanceIdRef.current ??= Symbol("StageInspector");

  useLayoutEffect(() => {
    if (!host || !stageId) return;
    const instanceId = instanceIdRef.current;
    if (!instanceId) return;
    host.registerInstance(stageId, instanceId, { title, width });
    return () => {
      host.unregisterInstance(stageId, instanceId);
    };
  }, [host, stageId, title, width]);

  if (!host || !stageId) return null;
  const container = host.hosts[stageId];
  if (!container) return null;
  return createPortal(children, container);
}
