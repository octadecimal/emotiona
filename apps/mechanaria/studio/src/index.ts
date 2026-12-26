import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Page } from "./page.tsx";
import "./styles.ts";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no element for the studio.");

createRoot(root).render(createElement(StrictMode, null, createElement(Page)));
