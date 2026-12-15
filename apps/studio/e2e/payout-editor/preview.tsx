import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../../src/styles.css";
import study from "../../../../docs/solar-ridge/service/study.json";
import {
  beginPayoutPlan,
  createPayoutDraft,
  finishPayoutPlan,
  inspectPayoutDraft,
} from "../../src/targets/payout-draft";
import { PayoutEditor } from "../../src/targets/payout-editor";
import type { PayoutEditorProps } from "../../src/targets/payout-editor";
import { parseRunSpec, serializeRunSpec } from "../../src/targets/service";

function fixtureDraft() {
  const variant =
    new URLSearchParams(window.location.search).get("fixture") === "variant";
  const run = study.find(
    ({ name }) => name === (variant ? "variant-g32" : "initial"),
  );
  if (!run) throw new Error("The payout editor study fixture is missing.");
  const { plan } = run.expectedSummary;
  const draft = createPayoutDraft(
    parseRunSpec({
      ...run.request.body,
      quotas: { mode: "fixed", counts: plan.quotas },
    }),
  );
  if (variant) return draft;

  const pending = beginPayoutPlan(draft);
  if (!pending)
    throw new Error("The payout editor fixture needs a valid spec.");
  const ready = finishPayoutPlan(pending.draft, pending.request, {
    plan: {
      ...plan,
      targetSigma: 5.197055695292768,
      keepPercent: 20,
      limitingBucket: 8,
      rtpContributionPoints: [
        0, 6.9345, 11.985, 12.6, 14.707, 15.834, 16.64, 8.45, 8.85,
      ],
    },
  });
  if (ready.planning.status !== "ready")
    throw new Error("The payout editor fixture response failed validation.");
  return ready;
}

function Preview() {
  const [{ draft, phase }, setState] = useState<{
    draft: PayoutEditorProps["draft"];
    phase: Parameters<PayoutEditorProps["onDraftChange"]>[1];
  }>(() => ({ draft: fixtureDraft(), phase: "settled" }));
  const { spec } = inspectPayoutDraft(draft);

  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight sm:text-3xl">
        Configure payouts
      </h1>
      <PayoutEditor
        draft={draft}
        onDraftChange={(draft, phase) => setState({ draft, phase })}
      />
      <script
        type="application/json"
        data-testid="preview-draft"
        data-phase={phase}
      >
        {spec ? serializeRunSpec(spec) : "null"}
      </script>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Payout editor preview root is missing");
createRoot(root).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
