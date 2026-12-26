import { buttonClassName } from "@slotbench/ui/button";
// A message that a source didn't answer: what happened, and what the person can
// do about it.

import { useStudioValue } from "../../model/draft";
import type { ChatAccount } from "./account";
import { Head, SendAgain } from "./cards";
import { useNeedsConnection } from "./connect-panel";
import * as copy from "./copy";
import { failureWords, nextSteps } from "./failure";
import type { Failure, NextStep } from "./failure";
import type { Conversation } from "./session";

export function FailureCard({
  failure,
  words,
  session,
  account,
}: {
  failure: Failure;
  words: string;
  account: ChatAccount;
  session: Conversation;
}) {
  // What was chosen since decides what is offered.
  useStudioValue(account.settings);
  const sources = useStudioValue(account.sources);
  const connecting = useNeedsConnection(account);
  const steps = nextSteps(failure, account.route(), sources, connecting);
  const { title, detail } = failureWords(failure);
  return (
    <article className="studio-chat-reply is-waiting" aria-label={title}>
      <Head tone="attention" title={title} small={detail} />
      {steps.length > 0 && (
        <div className="studio-chat-actions">
          {steps.map((step) => (
            <Step
              key={step}
              step={step}
              account={account}
              session={session}
              words={words}
            />
          ))}
        </div>
      )}
    </article>
  );
}

function Step({
  step,
  account,
  session,
  words,
}: {
  step: NextStep;
  account: ChatAccount;
  session: Conversation;
  words: string;
}) {
  if (step === "send-again")
    return <SendAgain session={session} words={words} />;
  const className = buttonClassName({
    variant: "secondary",
    className: "studio-chat-sm",
  });
  if (step === "openrouter-page")
    return (
      <a
        className={className}
        href={copy.openRouterKeys}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open OpenRouter
      </a>
    );
  const [label, press] = {
    connect: [
      account.isConnected() ? "Connect again" : "Connect OpenRouter",
      () => account.askToConnect(),
    ] as const,
    "use-openrouter": [
      account.isConnected() ? "Use OpenRouter" : "Connect OpenRouter",
      () => account.choose("openrouter"),
    ] as const,
    "paid-model": [
      "Use a paid model",
      () => account.choosing.set("paid"),
    ] as const,
    "free-model": [
      "Use a free model",
      () => account.choosing.set("free"),
    ] as const,
    "another-model": [
      "Choose another model",
      () => account.choosing.set("any"),
    ] as const,
  }[step];
  return (
    <button type="button" className={className} onClick={press}>
      {label}
    </button>
  );
}
