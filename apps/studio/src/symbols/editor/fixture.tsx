import "@fontsource-variable/inter";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { createSymbolStarter } from "../starter";
import { SymbolEditor } from "./index";
import { sandboxProjection } from "./sandbox-projection";

function SymbolEditorFixture() {
  const [applied, setApplied] = useState(createSymbolStarter);
  const [draft, setDraft] = useState(applied);
  const [notice, setNotice] = useState("");
  return (
    <>
      <SymbolEditor
        draft={draft}
        projection={sandboxProjection}
        sandbox
        onChange={(next) => {
          setDraft(next);
          setNotice("");
        }}
        onApply={(result) => {
          setApplied(result.draft);
          setNotice("Sandbox draft applied.");
        }}
        onCancel={() => {
          setDraft(applied);
          setNotice("Restored the last applied sandbox draft.");
        }}
      />
      <p className="symbol-fixture-notice" role="status">
        {notice}
      </p>
    </>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<SymbolEditorFixture />);
