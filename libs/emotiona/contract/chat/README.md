# Chat contract

The messages Studio, the service and the subscription worker share. The schemas,
limits, instructions, retry wordings and samples are here; the Rust types are in
[`../src/chat.rs`](../src/chat.rs), and Studio's checks in
`apps/emotiona/studio/src/chat`.

## Studio alone judges a reply

The service and the worker pass the model's text on in `reply` as it came,
without reading it. Studio checks it against `reply.schema.json` and its own
limits, and asks for the one retry. Rust has no reply validator. Its tests only
check that every sample reply, malformed ones included, passes through
unchanged.

## Changing the contract

A later change may add a sample or an optional field. It never changes the
meaning of one.

A field added to the **reply**:

1. In `reply.schema.json` it is required and nullable, like every property,
   because providers' strict structured output takes nothing else.
2. An older worker holds the older schema, so its model leaves the field out.
   Studio reads such a reply as if the field were null: the change that adds the
   field makes Studio fill in that one field before the schema check, and adds a
   sample without it. Every other missing property stays `wrong-shape`.
3. The contract version stays. The worker relays the text without reading it.

A field added to a **request, response, state or worker message** raises the
contract version (`CHAT_VERSION`, `chatVersion` and the schemas), because these
messages refuse unknown fields. An older worker then reads as too old.
