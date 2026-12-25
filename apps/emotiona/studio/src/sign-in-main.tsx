import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { SignIn } from "./auth/sign-in";

const root = document.getElementById("root");
if (!root) throw new Error("Sign-in root is missing");
createRoot(root).render(
  <StrictMode>
    <SignIn />
  </StrictMode>,
);
