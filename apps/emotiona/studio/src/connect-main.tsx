import { panelClassName } from "@slotbench/ui/panel";
import { buttonClassName } from "@slotbench/ui/button";
// The public page that OpenRouter returns to. It hands the sign-in code to the
// service from our own site, because the browser sends no session cookie with
// the return itself. It holds no Studio code.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { Brand } from "./brand";

const FINISH_PATH = "/api/studio/chat/openrouter/finish";
/** A little over the 20 seconds the service gives OpenRouter. */
const WAIT_MS = 30_000;

interface View {
  readonly status?: "passed" | "attention" | "failed";
  readonly heading: string;
  readonly text: string;
  readonly signIn?: true;
}

const connecting: View = {
  heading: "Connecting OpenRouter",
  text: "This takes a few seconds.",
};
const connected: View = {
  status: "passed",
  heading: "OpenRouter is connected",
  text: "Close this tab and go back to Studio.",
};
const refused: View = {
  status: "attention",
  heading: "Not connected",
  text: "OpenRouter came back without an approval. Go back to Studio to start again.",
};
const failed: View = {
  status: "failed",
  heading: "OpenRouter didn't connect",
  text: "Go back to Studio to start again.",
};
const ended: View = {
  status: "attention",
  heading: "This connection attempt has ended",
  text: "It was finished, cancelled or too old. Go back to Studio to see whether OpenRouter is connected, or to start again.",
};
const signedOut: View = {
  status: "attention",
  heading: "Sign in to connect",
  text: "You aren't signed in to Emotiona in this browser. Sign in here, then start again from Studio.",
  signIn: true,
};
const unreachable: View = {
  status: "failed",
  heading: "Emotiona couldn't be reached",
  text: "Check the connection. Go back to Studio to see whether OpenRouter is connected, or to start again.",
};

const outcomes = new Map([
  ["connected", connected],
  ["refused", refused],
  ["ended", ended],
]);

/** Takes the code out of the address, so that no history or reload keeps it. */
function takeReturn(): { code: string | null; state: string | null } {
  const { pathname, search } = window.location;
  window.history.replaceState(null, "", pathname);
  const query = new URLSearchParams(search);
  return { code: query.get("code"), state: query.get("state") };
}

async function finish(): Promise<View> {
  const body = JSON.stringify(takeReturn());
  let response: Response;
  try {
    response = await fetch(FINISH_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(WAIT_MS),
    });
  } catch {
    return unreachable;
  }
  if (response.status === 401) return signedOut;
  if (!response.ok) return failed;
  const answer: unknown = await response.json().catch(() => null);
  const result =
    typeof answer === "object" && answer !== null && "result" in answer
      ? answer.result
      : null;
  return (typeof result === "string" && outcomes.get(result)) || failed;
}

function ReturnPage({ view }: { readonly view: View }) {
  return (
    <div className="sign-in-page">
      <header className="sign-in-top">
        <Brand />
      </header>
      <main className="sign-in-main">
        <div className={panelClassName({ className: "sign-in sign-in-panel" })}>
          <h1 className="ui-title sign-in-heading">{view.heading}</h1>
          <p className="sign-in-error" role="status">
            {view.status && (
              <span
                className="ui-status"
                data-status={view.status}
                aria-hidden="true"
              />
            )}
            <span>{view.text}</span>
          </p>
          {view.signIn && (
            <a
              className={buttonClassName({ variant: "primary" })}
              href="/sign-in"
            >
              Sign in
            </a>
          )}
        </div>
      </main>
    </div>
  );
}

const container = document.getElementById("root");
if (!container) throw new Error("Connect root is missing");
const root = createRoot(container);
const show = (view: View) =>
  root.render(
    <StrictMode>
      <ReturnPage view={view} />
    </StrictMode>,
  );
show(connecting);
// Outside React, so that a second render can't send the code again.
void finish().then(show);
