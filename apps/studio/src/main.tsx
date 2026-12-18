// Temporary probe comment for Slice 5 frontend-only release_studio_preview verification.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { AuthGate } from "./auth/gate";

const root = document.getElementById("root");
if (!root) throw new Error("Studio root is missing");
createRoot(root).render(
  <StrictMode>
    <AuthGate />
  </StrictMode>,
);
