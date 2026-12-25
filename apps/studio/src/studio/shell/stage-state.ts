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
import type { LinesDraft } from "../../model/lines-draft";
import { stageOrder } from "../../model/registry";
import type {
  Stage,
  StudioFooterSummary,
  StudioRegistry,
  StudioStageSection,
} from "../../model/registry";
import {
  currentRunDraft,
  type RunDraftIdentity,
} from "../../runs/draft-identity";
import { useGenerationSelection } from "../../runs/selection";

export const LOCKED_STAGE_REASON = "Generate or select a result first";

export type StageMark = "done" | "lock" | "optional" | "";

function isLinesDraftLike(value: unknown): value is LinesDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    "symbols" in value &&
    "strips" in value &&
    "targets" in value
  );
}

function identitiesMatch(
  current: RunDraftIdentity | null,
  frozen: RunDraftIdentity | null,
): boolean {
  if (!current || !frozen) return false;
  if (current.mathHash !== frozen.mathHash) return false;
  if (current.payoutPlan !== null && frozen.payoutPlan !== null) {
    return current.payoutPlan === frozen.payoutPlan;
  }
  return true;
}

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
  visited,
  available,
  sandbox,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  stage: Stage | undefined;
  visited: readonly Stage[];
  available: readonly Stage[];
  sandbox: boolean;
}) {
  const selection = useGenerationSelection();
  const revision = useStudioValue(draft.revision);
  const history = useStudioValue(draft.history);
  const hasResult = Boolean(selection?.current);
  const settled = selection?.settled ?? true;
  const frozen = selection?.frozen ?? null;
  const lockActive = settled && !sandbox && !hasResult;

  const [draftMatch, setDraftMatch] = useState<{
    value: Draft;
    frozen: RunDraftIdentity | null;
    matches: boolean;
  } | null>(null);

  useEffect(() => {
    if (!hasResult || !frozen || !isLinesDraftLike(revision.value)) {
      return;
    }
    let active = true;
    const value = revision.value;
    void currentRunDraft(value).then(
      (identity) => {
        if (active) {
          setDraftMatch({
            value: revision.value,
            frozen,
            matches: identitiesMatch(identity, frozen),
          });
        }
      },
      () => {
        if (active) {
          setDraftMatch({ value: revision.value, frozen, matches: false });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [frozen, hasResult, revision.value]);

  const resultMatchesDraft =
    hasResult &&
    frozen !== null &&
    draftMatch?.value === revision.value &&
    draftMatch.frozen === frozen &&
    draftMatch.matches;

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

  const issueCount = registry.issueCount ? registry.issueCount(draft) : 0;
  const hasBlockingIssue = Number.isFinite(issueCount) && issueCount > 0;
  const maxReachedIndex = useMemo(() => {
    let max = stage ? stageOrder.indexOf(stage) : -1;
    for (const item of visited) {
      const idx = stageOrder.indexOf(item);
      if (idx > max) max = idx;
    }
    return max;
  }, [stage, visited]);

  const optimizeApplied = useMemo(() => {
    const activeLabels = history.labels.slice(0, history.position + 1);
    return activeLabels.includes("Apply candidate fit");
  }, [history.labels, history.position]);

  const summary: StudioFooterSummary | undefined = useMemo(
    () => registry.footerSummary?.(draft),
    // revision triggers recomputation when the draft changes.
    [draft, registry, revision],
  );

  const stageMarks = useMemo<Record<Stage, StageMark>>(() => {
    const hasLocked = (id: Stage) =>
      available.includes(id) &&
      Boolean(
        registry.editors[id]?.sections?.items.some(
          (item) => item.requiresResult,
        ),
      );
    return {
      game: maxReachedIndex > 0 && !hasBlockingIssue ? "done" : "",
      targets: maxReachedIndex > 1 && !hasBlockingIssue ? "done" : "",
      optimize: optimizeApplied ? "done" : "optional",
      generate: resultMatchesDraft ? "done" : "",
      analyze: lockActive && hasLocked("analyze") ? "lock" : "",
      export: lockActive && hasLocked("export") ? "lock" : "",
    };
  }, [
    available,
    hasBlockingIssue,
    lockActive,
    maxReachedIndex,
    optimizeApplied,
    registry.editors,
    resultMatchesDraft,
  ]);

  const stageMetas = useMemo<Partial<Record<Stage, string>>>(
    () => (stageMarks.optimize === "optional" ? { optimize: "optional" } : {}),
    [stageMarks.optimize],
  );

  const activeSection = currentSections?.items.find(
    (item) => item.id === activeSectionId,
  );

  return {
    stageMarks,
    stageMetas,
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
