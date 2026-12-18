// Temporary probe comment for Slice 4 frontend-only CI verification.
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
