import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { selectAutomatically } from "../../model/automatic-section";
import type { StudioDraft } from "../../model/draft";
import { useStudioValue } from "../../model/draft";
import type {
  Stage,
  StudioFooterSummary,
  StudioRegistry,
  StudioStageSection,
} from "../../model/registry";
import { useGenerationSelection } from "../../runs/selection";

export const LOCKED_STAGE_REASON = "Generate or select a result first";

export function formatCompactPercent(
  raw: string | undefined,
): string | undefined {
  if (!raw) return undefined;
  const match = /^(\d+)(?:\.(\d+))?%/u.exec(raw.trim());
  if (!match) return raw;
  const whole = Number(match[1]);
  const frac = match[2] ? Number(`0.${match[2]}`) : 0;
  return `${Math.round(whole + frac)}%`;
}

const noopSubscribe = () => () => undefined;
const emptyString = () => "";

export function useStageState<Draft>({
  draft,
  registry,
  stage,
  available,
  sandbox,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  stage: Stage | undefined;
  available: readonly Stage[];
  sandbox: boolean;
}) {
  const selection = useGenerationSelection();
  const revision = useStudioValue(draft.revision);
  const hasResult = Boolean(selection?.current);
  const settled = selection?.settled ?? true;
  const lockActive = settled && !sandbox && !hasResult;

  const currentSections = stage ? registry.editors[stage]?.sections : undefined;
  const sectionSignal = useMemo(
    () => (currentSections ? currentSections.read(draft) : null),
    [currentSections, draft],
  );
  const activeSectionId = useSyncExternalStore(
    sectionSignal ? sectionSignal.subscribe : noopSubscribe,
    sectionSignal ? sectionSignal.get : emptyString,
    sectionSignal ? sectionSignal.get : emptyString,
  );

  const [redirectNotice, setRedirectNotice] = useState("");
  const clearRedirectNotice = useCallback(() => setRedirectNotice(""), []);

  const sectionLocked = useCallback(
    (section: StudioStageSection) =>
      Boolean(lockActive && section.requiresResult),
    [lockActive],
  );

  useLayoutEffect(() => {
    if (!lockActive || !stage || !currentSections?.defaultUnlockedId) {
      if (hasResult) setRedirectNotice("");
      return;
    }
    const activeItem = currentSections.items.find(
      (item) => item.id === activeSectionId,
    );
    if (activeItem?.requiresResult) {
      selectAutomatically(
        currentSections,
        draft,
        currentSections.defaultUnlockedId,
      );
      setRedirectNotice(LOCKED_STAGE_REASON);
    }
  }, [activeSectionId, currentSections, draft, hasResult, lockActive, stage]);

  useEffect(() => {
    if (!stage || !currentSections?.items.some((item) => item.requiresResult)) {
      setRedirectNotice("");
    }
  }, [currentSections, stage]);

  const stageLocked = useCallback(
    (id: Stage) =>
      lockActive &&
      available.includes(id) &&
      Boolean(
        registry.editors[id]?.sections?.items.some(
          (item) => item.requiresResult,
        ),
      ),
    [available, lockActive, registry.editors],
  );

  const summary: StudioFooterSummary | undefined = useMemo(
    () => registry.footerSummary?.(draft),
    // revision triggers recomputation when the draft changes.
    [draft, registry, revision],
  );

  const activeSection = currentSections?.items.find(
    (item) => item.id === activeSectionId,
  );

  return {
    stageLocked,
    currentSections,
    activeSectionId,
    activeSection,
    sectionLocked,
    redirectNotice,
    setRedirectNotice,
    clearRedirectNotice,
    // A tour shows its own sample, so it never waits for a result.
    checkingResult:
      !settled && !hasResult && !sandbox && activeSection?.requiresResult,
    lockActive,
    summary,
    selectedRunId: selection?.current?.id ?? null,
  };
}
