import { TextAreaField } from "@slotbench/ui/field";
import { Button } from "@slotbench/ui/button";
import { Panel, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import { useCopy } from "../stage-kit/use-copy";
import type { Readiness } from "./client";
import "./send-result.css";

function Copy({
  text,
  label,
  fieldLabel,
}: {
  text: string;
  label: string;
  fieldLabel: string;
}) {
  const { state, copy, field } = useCopy<HTMLTextAreaElement>();
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => void copy(text)}>
        <span aria-live="polite">{state === "copied" ? "Copied" : label}</span>
      </Button>
      {state === "blocked" && (
        <div className="studio-export-send-blocked">
          <p className="ui-label" role="status">
            This browser blocked copying. The text is selected, so copy it from
            the field.
          </p>
          <TextAreaField
            ref={field}

            readOnly
            aria-label={fieldLabel}
            rows={text.split("\n").length}
            value={text}
          />
        </div>
      )}
    </>
  );
}

function shortHash(value: string) {
  return `${value.slice(0, 12)}…${value.slice(-4)}`;
}

/** How to send a downloadable result, with the identities the verifier names. */
export function SendResult({ review }: { review: Readiness }) {
  const identities = [
    ["Math", review.mathHash],
    ["Payout plan", review.planHash],
    ["Run hash", review.runHash],
  ] as const;
  return (
    <Panel
      className="studio-export-readiness-panel studio-export-send"
      aria-label="Send this result"
    >
      <PanelHeader>
        <h2 className="ui-heading">Send this result</h2>
        <p className="ui-label">
          Share links carry the design only, so send the archive for evidence.
        </p>
      </PanelHeader>
      <PanelBody>
        <ol>
          <li>
            <span className="ui-label">1</span>
            <div>
              <strong>Download the archive</strong>
              <span className="ui-label">emotiona-rounds.tar</span>
            </div>
          </li>
          <li>
            <span className="ui-label">2</span>
            <div>
              <strong>Send the file yourself</strong>
              <span className="ui-label">By email, chat or a shared drive</span>
            </div>
          </li>
          <li>
            <span className="ui-label">3</span>
            <div>
              <strong>Send the verifier link</strong>
              <span className="ui-label">
                It checks the file in their browser and uploads nothing
              </span>
            </div>
            <Copy
              text={new URL("/verify", window.location.origin).href}
              label="Copy link"
              fieldLabel="Verifier link to copy"
            />
          </li>
          <li>
            <span className="ui-label">4</span>
            <div>
              <strong>Ask them to compare these identities</strong>
              <span className="ui-label">
                The verifier shows the same names
              </span>
            </div>
            <Copy
              text={identities
                .map(([name, value]) => `${name}: ${value}`)
                .join("\n")}
              label="Copy all"
              fieldLabel="Identities to copy"
            />
          </li>
        </ol>
        <dl>
          {identities.map(([name, value]) => (
            <div key={name} className="ui-well">
              <dt className="ui-label">{name}</dt>
              <dd>
                <code className="ui-mono" title={value}>
                  {shortHash(value)}
                </code>
              </dd>
            </div>
          ))}
        </dl>
      </PanelBody>
    </Panel>
  );
}
