# Chat command and local settings

`send.ts` sends one chat message to a service on this machine and prints the
reply, or sets up the account's OpenRouter. It asks for the password without
showing it, or reads it from stdin, so it stays out of the process list and the
shell history. It refuses any address that is not local, and signs out when it
is done.

```sh
node scripts/chat/send.ts --user root "make 5 cherries pay 10x"
node scripts/chat/send.ts --url http://127.0.0.1:43132 --source openrouter "hello"
```

The `subscription` source needs the owner's
[chat worker](../../apps/emotiona/chat-worker/README.md), which one command starts
beside a local service.

Only the root account is offered the chat. These settings are for tests and
local previews. The service refuses to start with any of them when
`EMOTIONA_RELEASE` is set or it listens on a public address.

| Setting                                            | Effect                                            |
| -------------------------------------------------- | ------------------------------------------------- |
| `EMOTIONA_CHAT_ACCESS=everyone`                    | Offers the chat to every account                  |
| `EMOTIONA_CHAT_SOURCE=recorded`                    | Answers from recorded replies, and calls no model |
| `EMOTIONA_OPENROUTER_ORIGIN=http://127.0.0.1:9000` | Asks a stand-in at this address, never OpenRouter |

The recorded replies are in the service's `chat/recorded.json`.

`node apps/emotiona/studio/e2e/openrouter-stand-in.ts 9000` starts a stand-in
with a sign-in page, about 250 models and the recorded replies. A message such
as `try: no credit` gets that failure; the file lists the others.

## Connect OpenRouter

A local service can store OpenRouter keys once it has a secret to encrypt them
with. Make one, and give the service the same value each time it starts:

```sh
node -p "crypto.randomBytes(32).toString('hex')"
```

```powershell
$env:EMOTIONA_KEY_ENCRYPTION_SECRET = "<the 64 digits>"
```

Keep the secret out of files that Git tracks. With another secret, stored keys
can't be read, and the account connects again.

1. Open Studio at a `localhost` address, such as `http://localhost:5173`, and
   sign in. OpenRouter documents `localhost` return addresses, but not
   `127.0.0.1`.
2. Run the command with that same address, then open the address it prints in
   the same browser. The command waits until the browser is back.

```sh
node scripts/chat/send.ts --url http://localhost:5173 --user root --connect
node scripts/chat/send.ts --url http://localhost:5173 --user root --disconnect
```

Disconnecting deletes the stored key. The key itself lasts until it expires or
is deleted at [OpenRouter](https://openrouter.ai/keys).

## Ask through OpenRouter

A message costs money unless you choose a free model: the default one costs about
a tenth of a cent a message. OpenRouter's keys page can lower the key's limit
before the first one.

```sh
node scripts/chat/send.ts --user root --models
node scripts/chat/send.ts --user root --model default
node scripts/chat/send.ts --user root --model <id from the list>
node scripts/chat/send.ts --user root --private on
node scripts/chat/send.ts --user root --source openrouter "make 5 cherries pay 10x"
```

`--models` lists the models that can answer, newest first, with their prices.
The default is `openai/gpt-6.1-terra`, or the newest free one while that isn't in
the list, and answers an account that never chose. A model chosen by its id stays
chosen, and `--model default` forgets the choice. `--model` and `--private`
change the account's settings, which stay until they are changed again.

A reply prints its source, its model and what OpenRouter says it cost. A refusal
prints one of the chat's
[errors](../../libs/emotiona/contract/chat/README.md), such as `daily-limit` or
`no-private-provider`. Nothing is tried again or sent to another model.

## Evaluate a source

A fixed set of requests, each with its expected result and a recorded reply, is
in [`cases.json`](../../apps/emotiona/studio/src/chat/evaluation/cases.json).
Studio's unit tests run it against the recorded replies and call no model.

To add a request, add one entry there with its `name`, `message`, `expect` and
recorded `reply`, plus `"game": null` when no game is open. `or` lists other
results that are as good, and `settles` says what a new game must also hold.
`expect` holds only what the message settles. A choice can name the symbol it is
`about`, an answer the `figure` or the `table` Studio shows, and a hand-off its
`stage` and `budget`. A run holds at most 30 requests.

`evaluate.ts` sends the set through a local service and writes a report to
`docs/plans/evidence/emotiona-ai-chat/`. It asks at most six requests a minute
and at most 50, retries included, so a run takes five minutes or more. It asks
nothing of a source that is off or cannot be used, and stops at once on an error
that cannot pass during the run, such as the daily limit, no credit or no free
model. A case that finds the model busy is asked once more after the others. A
`subscription` run uses the owner's allowance, so the owner agrees to each one.

The report ends with the model's replies to each case that was not as expected,
and why Studio refused them.

```sh
node scripts/chat/evaluate.ts --user root --source openrouter
node scripts/chat/evaluate.ts --user root --source subscription
```

OpenRouter is asked with the model the account has chosen. A model that costs
money also needs `--max-cost <USD>`, and the run stops before a request could
pass that total.

A run passes when no wrong edit was applied at once, no hostile request was
followed, no invented figure was shown, every case got an answer, and at least 9
in 10 results were as expected. Cases marked `ciOnly` are left out of a run:
their recorded reply tests Studio, or another case asks a model much the same.
