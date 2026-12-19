import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import "./verifier/verifier.css";
import { VerifierApp } from "./verifier/verifier-app";

const root = document.getElementById("root");
if (!root) throw new Error("Verifier root is missing");
createRoot(root).render(
  <StrictMode>
    <VerifierApp />
  </StrictMode>,
);
