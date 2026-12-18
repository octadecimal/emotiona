import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { AuthGate } from "./auth/gate";

// Temporary frontend-only CI probe for Slice 4.
const root = document.getElementById("root");
if (!root) throw new Error("Studio root is missing");
createRoot(root).render(
  <StrictMode>
    <AuthGate />
  </StrictMode>,
);
