import { Button, IconButton } from "@slotbench/ui/button";
// Every model that can answer, from OpenRouter's live list. Nothing is chosen
// until it is pressed.

import { useEffect, useId, useRef, useState } from "react";
import { useStudioValue } from "../../model/draft";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import type { ChatAccount } from "./account";
import * as copy from "./copy";
import { moveFocus } from "./focus";
import { BackIcon, CheckIcon } from "./icons";
import type { Model } from "./openrouter-client";
import { dollars, estimate, priceLine, usualReplyTokens } from "./price";
import type { Conversation } from "./session";

/** Whether the model's name or id holds every word. */
function matches({ id, name }: Model, search: string) {
  const text = `${name} ${id}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => text.includes(word));
}

function Row({
  checked,
  name,
  price,
  detail,
  onPress,
}: {
  checked: boolean;
  name: string;
  price?: string | undefined;
  detail: string;
  onPress: () => void;
}) {
  return (
    <li>
      <button type="button" aria-pressed={checked} onClick={onPress}>
        <span className="studio-chat-tick" aria-hidden="true">
          {checked && <CheckIcon />}
        </span>
        <span>
          <b>{name}</b>
          <small>{detail}</small>
        </span>
        {price && <span className="studio-chat-price">{price}</span>}
      </button>
    </li>
  );
}

export function ModelList({
  account,
  session,
  first,
  done,
}: {
  account: ChatAccount;
  session: Conversation;
  /** What it opens with: one kind of model, or the kind in use. */
  first: "paid" | "free" | "any";
  done: () => void;
}) {
  const offer = useStudioValue(account.offer);
  const settings = useStudioValue(account.settings);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"paid" | "free">(() =>
    first !== "any"
      ? first
      : settings?.model && account.isFree()
        ? "free"
        : "paid",
  );
  const [problem, setProblem] = useState(false);
  const [saving, setSaving] = useState(false);
  // The conversation can't grow while the list is open.
  const [characters] = useState(() => session.characters());
  const field = useRef<HTMLInputElement>(null);
  const heading = useId();
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    void account.loadOffer();
  }, [account]);

  async function choose(model: string) {
    if (saving) return;
    setSaving(true);
    setProblem(false);
    const saved = await account.change({ model });
    setSaving(false);
    if (saved) done();
    else setProblem(true);
  }

  const list = offer && offer !== "failed" ? offer : null;
  const ofKind = list?.models.filter(({ free }) => free === (kind === "free"));
  const shown = ofKind?.filter((model) => matches(model, search.trim()));
  const isDefault = ({ id }: Model) => id === list?.defaultModel;
  shown?.sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)));
  const current = account.model()?.id;
  const about = (model: Model) =>
    characters === null || !list
      ? undefined
      : `about ${dollars(estimate(model, characters + list.addedCharacters))} a message`;

  return (
    <section className="studio-chat-models" aria-labelledby={heading}>
      <div className="studio-chat-models-top">
        <IconButton
          type="button"
          className="studio-chat-sm"
          label="Back to the conversation"
          onClick={done}
        >
          <BackIcon size={16} />
        </IconButton>
        <h3 id={heading}>Choose a model</h3>
        <SegmentedRadioGroup
          ariaLabel="Kind of model"
          value={kind}
          options={[
            { value: "paid", label: "Paid" },
            { value: "free", label: "Free" },
          ]}
          onChange={setKind}
        />
      </div>
      <input
        ref={field}
        type="text"
        role="searchbox"
        autoComplete="off"
        aria-label="Search models"
        placeholder={
          ofKind ? `Search ${ofKind.length} models` : "Search models"
        }
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <p className="studio-chat-note">
        {kind === "free"
          ? copy.freeNotice
          : `Paid models bill to your OpenRouter account. Prices are the most each can charge. An estimate counts this conversation and a reply of about ${usualReplyTokens.toLocaleString("en-US")} tokens; a longer one costs more.`}
        {settings?.privateOnly &&
          " “Private models only” is on. Studio can't tell beforehand which models have a private provider."}
      </p>
      {problem && (
        <p className="studio-chat-note" role="alert">
          Studio couldn't save your choice. Try again.
        </p>
      )}
      {offer === null && (
        <p className="studio-chat-note" role="status">
          Reading OpenRouter's list…
        </p>
      )}
      {offer === "failed" && (
        <div className="studio-chat-follow">
          <p className="studio-chat-note" role="alert">
            Studio couldn't read OpenRouter's list.
          </p>
          <Button
            type="button"
            variant="secondary"
            className="studio-chat-sm"
            onClick={() => void account.loadOffer()}
          >
            Try again
          </Button>
        </div>
      )}
      {shown && (
        <>
          <p className="studio-preview-sr-only" role="status">
            {shown.length} {shown.length === 1 ? "model" : "models"}
          </p>
          <ul aria-label="Models" onKeyDown={moveFocus}>
            {shown.map((model) => (
              <Row
                key={model.id}
                checked={model.id === current}
                name={model.name}
                price={model.free ? undefined : about(model)}
                detail={
                  (isDefault(model)
                    ? `The default${model.free ? " for now" : ""}. `
                    : "") + (model.free ? model.id : priceLine(model))
                }
                onPress={() => void choose(model.id)}
              />
            ))}
          </ul>
          {shown.length === 0 && (
            <p className="studio-chat-note">
              {search.trim()
                ? "No model matches."
                : `No ${kind} model can answer right now.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
