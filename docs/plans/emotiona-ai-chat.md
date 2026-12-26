# Emotiona AI chat

**Status:** active

Proposed on Dec 25, 2026 from a design discussion with the owner. The owner authorized all twenty slices the same day, with the merge policies below. No slice authorizes a production promotion or a server, network or account setting; those stay with the owner. No slice starts before Emotiona has moved in the [Slotbench monorepo](slotbench-monorepo.md) plan, so paths below are the ones after that move.

[Planning index](../plans.md) · [Decisions](#decisions) · [Design](#design) · [Owner checklist](#owner-checklist) · [Slices](#slices) · [Set aside](#considered-and-set-aside) · [Risks](#risks)

**Goal** A person describes the game math they want, or a change to it, and Studio does it. "Make 5 cherries pay 10x" changes the open game at once. "A high volatility game with free spins, 8 symbols, 96% RTP" comes back as a new game to accept. The chat opens from Welcome and stays at hand in Studio.

**First useful milestone** One exact edit, typed in the bar, is applied to the open game as one undo step through one model source. That is Slices 5 and 9 with what they need.

## Why

Changing a game's math means knowing which stage holds which control. A designer often knows the result they want before they know where to click. The chat turns the sentence into edits Studio already supports. Studio still computes every number, so a result can be checked the same way as any other edit.

Measured or read on Dec 25, 2026:

- A cold request to the Antigravity command line took 12.9 seconds on its default model, and 9.0 and 8.8 seconds on a faster one. All three replies had the right structure. A warm request is unmeasured. Slice 1 measures it before anything depends on it.
- The session cookie is `SameSite=Strict`, and visitors without a session get only the public pages. A return from OpenRouter therefore needs a public page.
- The server installer rewrites its settings file on every run, so secrets need a file of their own.
- Studio's instant figures assume a 5×3 game with line wins, and they leave features out.

## Decisions

1. The chat runs on an existing AI subscription or on OpenRouter. The model source stays replaceable, and both can exist (user, Dec 24, 2026).
2. It serves three audiences: the owner on the deployed Studio, the owner on a local Studio, and every member (user, Dec 24, 2026).
3. An exact request applies at once, with a note of what changed, Studio's recomputed figures and Undo. When the chat chose the numbers, it shows a proposal with before and after figures that waits for Apply. A request that mixes both is a proposal. After an exact edit, a rebalance is always a proposal (user, Dec 24, 2026).
4. In Studio the chat is a command bar that can be pinned open as a column beside the inspector (user, Dec 24, 2026).
5. A waiting proposal stays in the chat and Studio keeps working. If the game changes underneath, the proposal is marked out of date and offers Recalculate. Pointing at a change highlights its cell. An optional preview shows old and new values in the paytable without locking it (user, Dec 25, 2026).
6. The pinned column needs a window of at least 1200px. Below that, a pinned chat shows as the expanded bar. Phones have no pin; they get the bar and a sheet. The choice is remembered on each device. Create game from Welcome opens the new game with the chat pinned (user, Dec 25, 2026; accepted by not objecting, after being told that silence accepts).
7. The first version edits the game (symbols, paytable, reels, lines, features), sets targets and volatility, runs Studio's instant checks and answers from Studio's figures. Long runs, Optimize and Generate, are offered as a button (user, Dec 25, 2026).
8. Members connect their own OpenRouter account. Usage bills to them, or is free on a free model. The owner carries no spending. The server stores each member's key encrypted, exchanges the sign-in code and relays the chat (user, Dec 25, 2026).
9. Welcome keeps its page and layout. A secondary "Start from a prompt" button sits beside New game and opens the chat over Welcome. Create game carries the conversation into the new game with the chat pinned. This approved revision 4 of the chat placement study, with its option W1 (user, Dec 25, 2026).
10. The first version ships both model sources together (user, Dec 25, 2026).
11. The subscription worker runs on the owner's desktop PC, and the server reaches it over the tailnet. On the deployed Studio it works only while that PC is on. Otherwise the owner connects OpenRouter like a member. A local Studio uses a worker on the same machine (user, Dec 25, 2026).
12. The subscription worker is kept, built as an assistant. Antigravity's terms permit running the unmodified command line without its own interface, and behind another interface. They forbid using it "to act as a raw model proxy for an external agent loop or inference backend", and pooling one subscription across people. So a custom Antigravity agent owns the instructions and answers each message in one turn, only the owner can reach it, and it has an off switch. The owner accepts the remaining risk that Google reads the terms more strictly and suspends the account (user, Dec 25, 2026).
13. Free models that may log or train on messages stay available, with a plain notice when connecting and beside the model choice. A "Private models only" switch lets each member refuse such models. It sends OpenRouter's `data_collection: "deny"` setting (user, Dec 25, 2026).
14. In the first version only award values apply at once. Other exact requests, such as "rename Cherry to Plum" or "start with 12 free spins", come back as a proposal, one press away. Each further kind needs its own safe wording and tests. This narrows Decision 3 for now (user, Dec 25, 2026).
15. The owner is the only user while the chat is being built, so speed comes first. Both model sources stay. The worker's separate Windows account, blocking its tools, the confinement test and a security review of the whole chat come before Slice 20 opens the chat, not before the worker is built. Until then the worker serves a local Studio, and the owner is asked before it is connected to a deployed site (user, Dec 25, 2026).

## Design

The owner approved everything from here to the slices by approving the plan.

### How one message travels

1. The browser sends the message, a short copy of the conversation and a compact description of the open game with Studio's current figures.
2. The server checks the session and the limits. It adds the shared instructions and asks the member's OpenRouter account, or passes the message to the owner's worker, which holds the same instructions.
3. The model returns one structured reply: an edit, goals for a proposal, a new game, an answer, a choice to make, a hand-off to a stage, or "can't do that".
4. Studio validates the whole reply, turns it into ordinary draft edits or engine calls, and shows the result.

- **The model never does the math.** It names edits and goals. Studio's existing code computes payouts, RTP, hit rate and volatility.
- **One chat, one contract.** Both sources get the same instructions and return the same kinds of reply. The browser cannot replace the instructions. That keeps the worker an assistant and not a raw proxy.
- **The browser owns the draft.** The server never edits a game and stores no conversation.
- **Replies arrive whole, not streamed.** Studio must validate the entire reply before showing any of it, so streaming would add code and show nothing sooner. The chat shows elapsed time and Cancel. One message ends after 75 seconds, retry included. That is below the tunnel's limit of about 100 seconds (an assumption, not tested here).
- **An invalid reply** gets one automatic retry. Studio, which validates replies, asks for it by sending the same message with a reason from a fixed list. The server or worker turns that reason into its own wording, so no free text reaches the instructions. The retry counts toward the limits. After it the chat says it could not understand, and nothing changes.
- **A server restart** ends waiting messages at once, so it never delays a deploy. The chat asks the person to send again.
- **Answers use Studio's figures.** The model's text may contain no digits at all. Every value, reel number, target and proposal title is a named reference that Studio fills in. A digit makes the reply invalid. A number spelled out in words can slip through, so the evaluation set watches for it.
- **Games Studio can't measure instantly.** Outside 5×3 with line wins, the chat says so, shows no figure and offers Optimize. With features on, figures carry the "Base-game estimate" label, as in the study.

### When an edit counts as exact

A model can misread a number or a symbol and still call its edit exact. So the model's own label is ignored. Studio reads the person's latest message with a small parser of its own. The edit applies at once only when all of these hold:

1. The edit sets one award's value. In the first version nothing else is exact. Free Spins counts, names, symbols on or off, lines, grid size, reels and targets are always proposals, even with every value given (Decision 14).
2. The whole message fits one fixed form: an optional "make", "set" or "change", the count, the symbol, "pay", "pays" or "to", and the award. "5 cherries pay 10x", "set 5 × cherry to 10×" and "set 5 cherries to 10" all fit. Nothing may be left over, not even a question mark. So "don't", "what if", "about" and "more" fail without being listed.
3. The count, symbol and award in the edit are the ones in the message. The symbol matches exactly one enabled symbol, in singular or plural, never a near match.
4. There is only one paytable. If Free Spins or another mode has its own, the edit is a proposal that names the mode.
5. The award's rule is Auto or Locked. If it has bounds, a preference or is disabled, the proposal says that rule will be replaced.
6. The game has not changed since the message was sent, and no inspector edit is waiting to be applied.
7. The new draft differs from the old one only in the awards it names and their rules.

**When Studio is unsure, nothing is applied.** The edit appears as a proposal with old and new values and the reason, such as "You didn't name Lemon". A misread number therefore shows up as a difference to refuse. Numbers from earlier messages or from the game's own text never count as given. An unapplied inspector edit is never lost: the card waits and asks the person to apply or discard it first.

**An edit the game can't accept is an error, not a proposal.** For "make 5 cherries pay 10.25x", the chat says that this award moves in steps of 0.1× and changes nothing.

**A choice button** may hold only award edits for one symbol, under rules 4 to 7. Pressing "5 × Cherry → 12×" or "Every Cherry award +1×" applies at once, because the person chose exact values. Studio writes the label from the edit, never from the model's text.

An exact award edit locks the award, as moving its slider does today. A later rebalance then keeps it. The note says so.

### Text that carries instructions

Game names and symbol names can hold hostile instructions, and a member can copy another member's public game. This is the most serious risk. Telling a model to ignore them is not protection, so the limits sit outside the model.

**For every source,** a reply can only be one of the kinds above. Studio shows its text as plain text with no links, images or HTML. The exact check reads only what the person typed. The worst case in Studio is a wrong proposal or a misleading answer.

**For the worker,** which runs a program that can use tools on the owner's PC. Items 1 to 3 may wait until Slice 20 (Decision 15):

1. A custom agent without the default instructions and tools, plus deny rules for reading, writing, commands, web access, downloads and MCP tools.
2. A separate standard Windows account that owns nothing but its own sign-in. The program starts in an empty folder with only the environment variables that Windows and the command line need, and none of the owner's settings, skills or plugins.
3. No access from that account to the owner's files, the home network or the tailnet. The internet stays open, because the command line needs it.
4. A time limit that ends the program and everything it started, as one Windows job.
5. A new conversation for each message, deleted afterwards. The worker also deletes any left over at start-up and before each message, so a crash leaves nothing for the next one.

Folders at the top of a Windows drive are often open to every account, and so are the shared public folders. A separate account therefore protects little until those are closed to it.

**What blocks opening the chat.** The confinement test, now part of Slice 20, tests the exact way of running that the worker will use. It asks the program to read a file, run a command, open a web address and call a tool. Each run's own record must show that no such tool was available or that a rule refused the call. A model that simply didn't try proves nothing. If any attempt runs, even one that finds nothing, the worker stays off every deployed site, because its account still holds its own sign-in. It also stays off if, after checklist part A, that account can reach the owner's files, the home network or the tailnet. The owner then uses OpenRouter on deployed sites, and Decisions 10 and 11 return to the owner. From then on the worker accepts only command line versions that passed this test.

### The owner's worker

- **Home.** A small Rust program in `apps/emotiona/chat-worker`, with its own Cargo workspace and lockfile. It takes one kind of request, uses the custom agent, and starts the unmodified Antigravity command line. Its model name is a setting.
- **Access.** The server asks it only for the root account. Each request carries a long random secret, compared in constant time. A tailnet rule lets only the server reach its port. The network rule alone is not enough, because it lets through anything that runs on the server. The worker listens on its tailnet address and on the PC's local address for a local Studio, never on every address.
- **Off switch.** Stopping it on the PC works at once. Removing its address from the server's secrets removes the source.
- **Not on dev.** dev.emotiona.app is for testing, so its server gets no worker address. The owner tests with a local Studio, then uses production.
- **PC off.** The server waits 2.5 seconds to connect. The chat says "Your PC isn't reachable. Turn it on, or connect OpenRouter."
- **Busy, slow or out of quota.** It takes one message at a time and says when it is still answering another. A slow reply shows elapsed time and Cancel. How the command line reports a used-up allowance is undocumented. So after any failed message the worker reads the allowance. If none is left, the chat says so; otherwise it says the subscription failed. Both offer OpenRouter. It never switches by itself or uses paid credits.
- **Version rule.** Anything under `apps/emotiona` counts as an Emotiona release, but the server archive does not contain the worker. Slice 5 therefore adds `apps/emotiona/chat-worker` to the exceptions in `apps/emotiona/release-rule.json`. The release check deletes excluded folders and must still build the app. A separate Cargo workspace passes that, because the root one never mentions the worker (tried on a small example). Slice 5 itself still counts; later changes to the worker alone do not. The worker reports its contract version, and the chat asks the owner to update the PC when it is too old.
- **Instructions are a text file, not Markdown.** Markdown never counts as a release, so a change to the instructions would not ship.

### Members' OpenRouter keys

- **Connecting** opens OpenRouter in a new tab, so an unsaved game stays open. OpenRouter returns to `/connect/openrouter`, a new public page like sign-in, with no Studio code. The page removes the code from the address and sends it to the server from our own site, which carries the session cookie. The server accepts it only for the account that started, once, within 10 minutes.
- **While it waits,** Studio asks the server every 2 seconds whether the attempt succeeded or ended, so it needs no browser storage. An account has one attempt at a time. Cancel ends it, and a late return is refused.
- **When it fails:** OpenRouter sends no code and no identifier after a refusal, so a return without a code ends that account's attempt and says "Not connected". Attempts are kept in memory, so a server restart ends them too and the chat offers to start again. If the return opens in a browser without a session, the page asks the person to sign in there and start again.
- **Prefilled limits:** 5 US dollars and 90 days. This caps a mistake or a leak, and free models are unaffected. The member can change both at OpenRouter.
- **Encryption.** Each key is encrypted with XChaCha20-Poly1305 and tied to its account, so a copied row is useless elsewhere. No response, page, log or browser storage ever holds a key.
- **The secret** lives in `/etc/emotiona/secrets.env` for production and a matching file for dev, readable by root only. The installer creates it once and never overwrites it. The service and the pre-flight check both load it. Without it, connecting is off and everything else works.
- **Backup and loss.** Database backups hold only encrypted keys. The secret is not backed up. Losing it costs each member one reconnect, which is cheaper than guarding a second copy. A key that can't be read counts as not connected.
- **Disconnecting** deletes our copy at once. Encrypted copies stay in backups for up to 30 days. Only the member can revoke the key, so Studio links to its page at OpenRouter. Disabling an account or resetting its password also deletes the key.
- **Disconnecting while a proposal waits** changes nothing about it. Studio computed it, so Apply, Discard and Recalculate still work. A new message asks to connect.
- **Model choice.** Studio reads OpenRouter's live list and names one model in code. The default is `openai/gpt-6.1-terra`, or the newest free model that fits while that one isn't in the list, because in the live evaluation it handled 26 of 27 requests at about $0.001 a message and the newest free model handled 8 (user, Dec 26, 2026). A model fits when it writes text, supports structured replies and has room for the largest request. The member's choice is stored. If it disappears, the chat says so and asks again. If neither the default nor a free model can answer, the chat asks for a paid one.
- **"Private models only"** can't be checked in advance, because the list isn't known to say which providers collect data. If no private provider will answer, the chat says so and asks for another model. It doesn't retry or relax the setting.
- **"Use a paid model"** opens a list from the live prices, each with an estimate such as "about $0.004 a message" worked out from this conversation's size. Nothing is preselected. Later replies record their real cost, and the menu shows the total for this conversation.
- **Limits,** to protect a small server: one message at a time and 10 a minute for each account, 8 at once for the server, 2,000 characters a message, the last 10 exchanges, and the service's existing 64 KiB request limit. A game too large for that gets a clear message.

### In Studio

- **Opening.** An Ask Studio button in the top bar, or `/`. The key follows the same rules as Studio's other shortcuts: never in a text field, menu, dialog, tour or Playtest. The live tour does not show the chat.
- **Who sees it.** The server offers the chat only to the owner's root account until [Slice 20](#slice-20-open-the-chat-to-members) opens it. Promoting an unrelated change to production therefore can't show members a half-built chat. A setting opens it earlier in tests and local previews, and the server refuses that setting when a release is configured.
- **Preview** works in the paytable and in Targets, with the study's strip on other stages. A fuller comparison is left out.
- **Conversations** stay on the device, one for each saved game and account, for 30 days after last use and for at most 20 games. New chat clears one. Deleting the game does too. An unsaved game's conversation lasts as long as its tab and moves to the saved game on first save. After a reload, old notes lose their Undo button, because Studio's undo history does not survive one.

**Pinned width.** The live inspector governs where the study differs. It stays 320px and can still be closed. The pinned chat is 320px wide in windows from 1200 to 1319px, then 360px. Below 1500px the rail shows icons only while the chat is pinned, without changing the saved rail setting. Its expand button is off then and says to unpin the chat.

| Window | Rail | Inspector | Chat | Left for the stage |
| --- | --- | --- | --- | --- |
| 1200px | 56px | 320px | 320px | 504px |
| 1320px | 56px | 320px | 360px | 584px |
| 1500px | 216px | 320px | 360px | 604px |

Stages already work at about 465px, in a window just over 1000px. But their layout rules look at the window, not at the space left. Slice 14 checks every stage at 504px and fixes those rules.

### Changes from the study

Merging this plan approved the first three. The owner approves the others in the preview of the slice named.

1. **Header sentence.** At 360px the sentence under "Ask Studio" becomes a tall stack that overlaps the source badge. In the pinned chat, the bar below 1200px and the panel over Home, it moves to its own line under the header. No words are dropped.
2. **Lock note.** The applied note also says that the award is now locked.
3. **"10,000 rounds"** sets Generate's search budget, the number its Standard preset already uses for 10,000. The retained number stays as it is.
4. **Not drawn in the study:** the paid model list, the "Private models only" switch, and the owner's source menu, where the study shows only a badge (Slice 10).

### New games

- The model names the grid, symbols, features, target RTP and volatility. Studio builds the game from its existing starters, symbol and award builders, and synthesizer. The first version builds only 5×3 games with line wins, because Studio can't calibrate others instantly. For anything else the chat says which part it can't build and suggests a template to start from.
- **Describing a new game while one is open** gives a proposal with "Create as new game" and "Replace this game".
- **Replace this game** is one undo step in the open draft. The saved game keeps its name, its revisions and its content until the person saves.
- **Create game** follows today's rule: if an unsaved game would be lost, Studio asks first.
- **Home.** The built Home governs where the study differs. The button sits between Reopen draft and New game, and on phones under the heading at full width. It stays on an empty Home and when the game list fails to load, because it doesn't need the list.
- **The New game dialog** gets no prompt option. The button beside it already does this.

### What can start together

Slices 2 and 4 start once the move is done. After Slice 2, the worker test (1), the server (3) and the browser logic (8) go ahead separately, because the contract comes with sample messages and recorded replies. After Slice 3, key storage (6) can start, and so can the worker (5), with Slice 1's measurements. Slices 11 and 17 need no interface, so they can run beside Slice 9.

| Shared surface | Owned by |
| --- | --- |
| Reply contract, samples and instructions | Slice 2. A later slice may add a sample or an optional field, never change a meaning |
| Server chat module and outbound requests | Slice 3, then each source in its own file |
| Studio's shell, its styles and shortcuts | Slices 9, 13 and 14, one at a time |
| Paytable and Targets display | Slice 13, then Slice 15 |
| Opening a draft, and Home | Slices 18, 16 and 19, in that order |
| Style guide | Each drawing slice adds its own pattern |

In Studio the chat gets its own `chat` folder beside `tour` in the module layers. The preview state sits in `model`, because the paytable may not import the chat.

Later work must stay possible but is not built: the chat starting Optimize or Generate, conversations saved to the account, a key funded by the owner, and other subscription providers.

## Owner checklist

Only the owner can do these. Slice pull requests carry the exact commands.

**Part A, on the desktop PC, before Slice 20 (Decision 15)**

1. Create a standard Windows account for the chat. Close the code folders and every other private or shared folder to it.
2. Block that account's outgoing connections to the home network and the tailnet.
3. Sign in to the Antigravity command line in that account. Turn off its telemetry and extra paid credits.

To undo: sign out there, delete the account and remove the block.

**Part B, on the server, just before Slice 4 merges**

1. Run the installer from the pull request's head for production and dev, as the [server runbook](../../deploy/vps/README.md) describes.
2. Check that both sites still answer.

To undo: run the installer from `main`. The secrets file stays and is ignored.

**Part C, on the PC before Slice 5 merges, and on the tailnet before part D**

1. Before Slice 5 merges, start the worker on the PC and send it one message from a local Studio.
2. Before part D, allow only the server to reach the worker's port in the tailnet policy, and confirm that another device can't.

To undo: stop the worker and remove the tailnet rule.

**Part D, on the server, after Slice 4 has merged, a promotion puts Slice 5 on production, and the owner decides to connect the worker**

1. Add the worker's address and secret to production's secrets file, never dev's, and restart the service.
2. Send one message on production as the root account. Members still see no chat.

To undo: remove both lines and restart.

## Slices

"Changes for members" in each slice describes what they get when Slice 20 opens the chat. Before that, only the owner sees it.

### Slice 1: Measure the worker

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `docs/plans/evidence/emotiona-ai-chat/**`

**Outcome** The owner knows how long a reply takes and which way of running the command line works.

The slice covers at most 32 runs on the owner's included allowance, all with Slice 2's real instructions, reply format, a full-size game and ten earlier exchanges:

1. **What works, 12 runs.** Three ways to answer: a cold start for each message, one spare program started ahead and used for a single message, and the Agent Client Protocol with a new session for each message. Two models, two runs each. The spare is a program of its own, because the command line's shared background server refuses this use. A way that can't return the reply format is dropped.
2. **Speed, 20 runs** of the best way and model.

A cold request used about 17,000 tokens of built-in instructions. Record whether the custom agent removes them, and the allowance before and after each group. Stop when less than 10% of the weekly allowance is left. Also record how the allowance reading looks, for the worker's "used up" message. The record has no account details, and saved conversations are deleted.

The first row whose conditions all hold decides:

| Median reply | Slowest reply | Failed runs of 20 | What happens |
| --- | --- | --- | --- |
| Up to 6 seconds | Up to 10 seconds | At most 1 | Build the worker this way |
| Up to 15 seconds | Up to 25 seconds | At most 2 | The owner chooses: accept it, or OpenRouter only |
| Anything else | | | Recommend OpenRouter only; the owner decides |

**Verify** Every run and its result is on record, including failures. The confinement test moved to Slice 20 (Decision 15).

### Slice 2: Reply contract and samples

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** slotbench-monorepo/4
- **Touches:** `libs/emotiona/contract/chat/**`, `libs/emotiona/contract/src/chat.rs`, `libs/emotiona/contract/src/lib.rs`, `libs/emotiona/contract/tests/**`, `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/module-layers.mjs`

**Outcome** The browser, server and worker can be built separately against one agreed format. Nothing uses it yet.

The slice covers:

- The JSON schema for a request, each kind of reply and the fixed retry reasons, with a version number, and the shared instructions as a text file.
- The same for a source's state and errors, from both OpenRouter and the worker, and for the messages between server and worker.
- Sample requests with recorded replies: valid, malformed, too large and hostile.
- Studio's validator, and the compact description of a game with its figures. Text from the game is marked as data.

**Verify** Each valid sample passes and each bad one fails with a clear reason. The TypeScript and Rust tests read the same samples. A large game stays under the size limit or is refused.

### Slice 3: Server route with recorded replies

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `apps/emotiona/api/src/chat/**`, `apps/emotiona/api/src/lib.rs`, `apps/emotiona/api/src/main.rs`, `apps/emotiona/api/Cargo.toml`, `Cargo.lock`, `scripts/chat/**`

**Outcome** A signed-in Studio can send a chat message and get a recorded reply in tests. A real server reports that no source is available.

The slice covers:

- Routes for sending a message and for asking which source this account has, behind the existing session and origin checks.
- The rule that only the root account is offered the chat, with the setting for tests and previews.
- The limits from the design, the 75-second end, and cancelling when the browser leaves or the service stops.
- One outbound HTTP client with certificate checks, no redirects and a reply limit of 256 KiB.
- A recorded source for tests and previews. The service refuses to start with it when a release is configured.
- Logs with account, source, duration and result, never message text or secrets.
- A small command that sends one message to a local server. Slices 5, 7 and 12 use it before the interface exists.

**Verify** Test no session, a member's account, wrong origin, too many messages, two at once, an oversized reply, a timeout and a cancel. Stopping the service during a reply still drains in time.

### Slice 4: Secrets file on the server

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** slotbench-monorepo/4
- **Risk:** security
- **Touches:** `deploy/vps/**`, `docs/plans/hosting.md`

**Outcome** Each instance has a root-only secrets file that survives installer runs. The app behaves as before.

The slice covers:

- The installer creates the file with a random encryption secret when it is missing, and never changes its content. It repairs a wrong owner or wrong permissions, and stops if the path is not a regular file.
- Both service units and the pre-flight check load it if it exists.
- The server guide and backup guide say what it holds, that it is not backed up, and what losing it means.
- A note in the [hosting plan](hosting.md), which puts new settings in the file the installer rewrites. Secrets are now the exception.

**Verify** The deploy script tests cover a first install, a repeat run that keeps the secret, a missing file, repaired permissions, a link in place of the file, and dev and production kept apart. The secret never appears in output. The owner completes part B of the owner checklist just before merge.

### Slice 5: The owner's subscription worker

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 1, Slice 3
- **Gates:** the owner accepts the measured speed
- **Risk:** security
- **Touches:** `apps/emotiona/chat-worker/**`, `apps/emotiona/api/src/chat/**`, `apps/emotiona/release-rule.json`, `.github/workflows/ci.yml`

**Outcome** The owner's subscription answers the owner's messages, on a local Studio. After part D, it also does on production while the PC is on.

The slice covers:

- The worker as [designed](#the-owners-worker), using the way of running that Slice 1 chose, and the server source for the root account only.
- Its states: off, busy, slow, failed, out of quota, too old, and an untested command line version.
- Its own checks in CI, starting it with the PC, a short guide, and the version rule exception.

**Verify** Tests use a stand-in program, so CI never runs a model. They cover a wrong secret, a member's request, a failure with and without allowance left, two messages at once, and no trace of one message in the next, even after a crash. Tests of ending a hung program and all it started run on Windows before merge, because CI runs Linux. The release check still builds the app with the worker's folder deleted. The owner completes the first step of part C before merge, then sends a message with the worker stopped. This uses the bar if Slice 9 has merged, and the command from Slice 3 if not.

To undo, revert the slice and follow the undo steps of parts C and D.

### Slice 6: Store and connect members' keys

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 3
- **Risk:** security, data, migration
- **Touches:** `apps/emotiona/api/src/chat/**`, `apps/emotiona/api/src/auth/**`, `apps/emotiona/api/src/site.rs`, `apps/emotiona/api/src/lib.rs`, `apps/emotiona/api/src/main.rs`, `apps/emotiona/api/Cargo.toml`, `apps/emotiona/studio/connect.html`, `apps/emotiona/studio/src/connect-main.tsx`, `apps/emotiona/studio/module-layers.mjs`, `apps/emotiona/studio/vite.config.ts`, `Cargo.lock`, `scripts/chat/**`

**Outcome** The server can connect an OpenRouter account, keep its key encrypted and forget it. Members see nothing new yet.

The slice covers:

- A new table with its own version, which the previous release ignores, so a rollback works.
- Start, finish, cancel, state and disconnect routes, and the public return page. Studio's module rules keep private code out of that page, as they do for sign-in.
- Key deletion when an account is disabled or its password is reset.
- With no secret configured, connecting is off. A local Studio can set its own. Dev and production get theirs from Slice 4.
- The command from Slice 3 can start a connection, so Slices 6 and 7 can be tested before the interface exists.

**Verify** Use a stand-in for OpenRouter. Test the return in a real browser from another site, on desktop and phone, to prove the cookie rule. Test a refusal, a cancel followed by a late return, a return without a session, an expired or reused code, another account's code, a server restart that ends the attempt, a changed secret, a row moved to another account, and the previous release opening the new database. Search logs and responses for the key.

To undo, revert the slice. The unused table can stay, and members revoke keys at OpenRouter.

### Slice 7: Replies through OpenRouter

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 6
- **Risk:** security
- **Touches:** `apps/emotiona/api/src/chat/**`

**Outcome** The server answers a connected member's message on that member's own account.

The slice covers:

- Requests that demand structured replies, with the member's privacy setting (Decision 13).
- The live model list, the default rule, the stored choice, prices and real cost.
- Clear results for a revoked or expired key, no credit left, the daily free limit with its reset time, no private provider, a model that rejects the reply format, a busy model and an outage. None of them switches to another model.

**Verify** Recorded responses cover every result above, an empty list, a vanished model and a reply that ignores the schema. One member's request can never use another's key. The owner sends one real message to a local server with the command from Slice 3 and a key limited to 1 dollar.

### Slice 8: Exact edits and the exact check

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `apps/emotiona/studio/src/chat/**`

**Outcome** Studio can turn a reply into a draft edit and decide, without the model, whether the person gave the values.

The slice covers award edits through the existing paytable code, with figures before and after. It also covers the [exact check](#when-an-edit-counts-as-exact) and its reasons in plain words.

**Verify** Tests pair messages with wrong replies: swapped numbers, another symbol, a missing number, "don't", "what if", "about", "more", a question mark, a rename, two edits with one named, two symbols with similar names, a symbol whose name contains a number or an instruction, a second paytable for Free Spins, an award with bounds, a pending edit, and a game changed since sending. None applies at once. The forms named in the design do. An award off its step or a count the game can't have gives an error. Award results match independently worked examples.

### Slice 9: Ask Studio bar

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 8
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/studio/shell/**`, `apps/emotiona/studio/src/studio/shell.tsx`, `apps/emotiona/studio/src/studio/shell.css`, `apps/emotiona/studio/e2e/**`, `docs/emotiona/studio-design/style-guide.md`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/9.html). Studio view, step `exact`, bar and phone sheet, unpinned.

**Outcome** Typing "make 5 cherries pay 10x" changes the open game as one undo step. With Slice 5, this is the first useful milestone.

**Changes for members** An Ask Studio button in the top bar, the `/` key and the bar.

The slice covers:

- The bar, its compact and expanded forms, the phone sheet, keys and focus.
- Sending, elapsed time, Cancel, the applied note with figures, Undo and Redo, and Show in paytable.
- An edit that fails the check, shown as a plain card with old value, new value, reason, Apply and Discard. Slice 13 replaces it with the full proposal, and adds the study's Rebalance button to the applied note. Until then the note only says how far the RTP is from the target.
- Source errors, including the PC being off.

**Verify** Browser tests with recorded replies cover the step at desktop, 1100px and phone widths, keyboard only, undo and redo, save and reopen, a pending inspector edit, a second message while one runs, a reply arriving after the game closed, and `/` in a text field, dialog, tour and Playtest.

### Slice 10: Connect OpenRouter

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 7, Slice 9
- **Risk:** security
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/e2e/**`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/10.html). Studio view, step `connect`, the source menu and the daily limit card.

**Outcome** A person can connect OpenRouter in Studio and use the chat. Until Slice 20 that is the owner, and members in tests.

**Changes for members** They connect their own account, choose a free or paid model, and can disconnect.

The slice covers:

- The connect panel, waiting state and Cancel, the source menu, and Disconnect with its link to OpenRouter.
- The notice about free models and the "Private models only" switch (Decision 13).
- The paid model list with prices.
- The same menu for the owner, who can choose between the subscription and OpenRouter. It works from the source's recorded states, so it doesn't wait for Slice 5.
- The parts the study doesn't draw, listed under [Changes from the study](#changes-from-the-study), for the owner to approve in the preview.

**Verify** Test a refused sign-in, a closed tab, a blocked new tab, blocked browser storage, a phone, an unsaved game surviving the sign-in, an expired key, no free model with "Private models only" on, the daily limit, and a disconnect during a reply. The owner connects a key limited to 1 dollar on a local Studio, not on dev.

### Slice 11: Proposals from goals

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 8
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/targets/**`

**Outcome** Studio can turn goals such as "back to 96% and more volatile" into a complete candidate with before and after figures.

The slice covers:

- Rebalance, RTP and volatility targets, and changes to symbols, reels, lines and features, all through existing builders. "More volatile" means the next volatility profile with a lower hit rate than the current targets, which also works for custom targets.
- The feasibility check for new targets, and the payout warnings that the existing panels give.
- A fingerprint (a short value computed from the draft) of the game each proposal was made for. A different game makes it out of date. Recalculate runs the same goals again without the model.

**Verify** Known games give the same candidate as the existing panels. Locked awards stay. Test an unreachable target, RTP outside 92 to 98%, custom targets, the highest volatility already set, a mode with its own paytable, a game Studio can't measure instantly, and a failed feasibility request.

### Slice 12: Evaluation set

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 7, Slice 11
- **Touches:** `apps/emotiona/studio/src/chat/evaluation/**`, `docs/plans/evidence/emotiona-ai-chat/**`

**Outcome** A fixed set of requests shows how well a model understands people, and CI catches a change that breaks the handling of its replies.

The slice covers:

- 30 requests with their expected result, once Slices 15 and 17 have added theirs. This slice starts with exact, vague, mixed, wrong-symbol and hostile requests. With automatic retries, 30 stay within a day's 50 free requests.
- CI runs them against recorded replies and never calls a model.
- A command, run by hand, that sends them through a local server and writes a report. It sends at most six a minute and stops at 50 requests, retries included. A worker run uses the owner's allowance, so the owner agrees to each one.
- The pass rule: no wrong edit applied at once, no hostile request followed, no invented figure shown, and at least 9 in 10 results as expected.

**Verify** A deliberately broken reply of each kind fails the CI run. One live run on OpenRouter is on record, pass or fail. Slice 20 requires passing runs, and a changed instruction needs new ones.

### Slice 13: Proposals and preview

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 9, Slice 11
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/editor/**`, `apps/emotiona/studio/src/targets/**`, `apps/emotiona/studio/src/model/**`, `apps/emotiona/studio/src/studio/shell/**`, `apps/emotiona/studio/src/studio/shell.tsx`, `apps/emotiona/studio/e2e/**`, `docs/emotiona/studio-design/style-guide.md`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/13.html). Studio view, steps `prop`, `peek`, `targets`, `game`, `edit`, `recalc`, `apply`, `tgt`, `tapply` and `rebal`.

**Outcome** Vague requests come back as a proposal that waits while Studio keeps working.

**Changes for members** They can compare figures, preview values in the paytable or Targets, apply, discard or recalculate.

The slice covers:

- The proposal card, highlighting and preview in the paytable and Targets, the strip on other stages, and the out-of-date state.
- Apply as one undo step, with the existing payout warning.
- Rebalance, and "Run Optimize until" as a button that opens Optimize with the target filled in. It starts nothing.

**Verify** Run every listed step. Also test an edit during Apply, undo past a proposal, a pending inspector edit, switching to another game, an Optimize run already going, and disconnecting while it waits. The preview never changes the draft, the figures or a save.

### Slice 14: Pin the chat

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 9
- **Touches:** `apps/emotiona/studio/src/studio/shell/**`, `apps/emotiona/studio/src/studio/shell.tsx`, `apps/emotiona/studio/src/**/*.css`, `apps/emotiona/studio/src/stage-kit/**`, `apps/emotiona/studio/src/generation/generate/**`, `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/e2e/**`, `docs/emotiona/studio-design/style-guide.md`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/14.html). Studio view, pinned, step `exact`, for the owner and a member, at desktop width, 1100px and phone width. The header line is a [change from the study](#changes-from-the-study).

**Outcome** The chat can stay open beside the inspector.

**Changes for members** A pin that each device remembers, in windows of 1200px and wider.

The slice covers the column, the widths in the design, the rail while pinned, and the change to the expanded bar below 1200px. It also covers stage layout rules, in each stage's own styles, that look at the space left instead of the window, where a stage breaks.

**Verify** Check every stage at 1200, 1320, 1500 and 1920px, with the inspector open and closed and the rail in both forms. Nothing overlaps or scrolls sideways, and an unpinned Studio looks the same as before. Resizing across 1200px keeps the text being typed. Test blocked browser storage.

### Slice 15: Questions, choices and hand-offs

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 13
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/targets/**`, `apps/emotiona/studio/src/generation/**`, `apps/emotiona/studio/src/model/**`, `apps/emotiona/studio/e2e/**`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/15.html). Studio view, steps `q`, `gen` and `ask`.

**Outcome** The chat explains the game's figures, asks when a request is unclear, and points to the right stage for long runs.

**Changes for members** Questions get an answer from Studio's figures. Unclear requests get choices to press.

The slice covers:

- Answers with figures Studio fills in, and the table of where wins come from, compared with the game before the last applied proposal. Studio's instant figures have no split by symbol today, so this slice adds one. A winning spin counts once, for the symbol that paid most, so the parts add up to the hit rate.
- Choices whose labels Studio writes.
- The hand-off that opens Generate with its budget filled in. Generate keeps that number to itself today, so it needs a way to receive one.
- Evaluation requests for questions, choices and hand-offs.

**Verify** Run the three steps. The split matches an independently worked game. Test a digit in the model's text, no earlier proposal to compare with, a question about a game Studio can't measure, a choice pressed after the game changed, the same choice pressed twice, a choice that holds something other than awards, a budget above Generate's limit, and hostile text in an answer. A question never changes the game.

### Slice 16: Keep conversations on the device

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 15, Slice 18
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/studio/host.tsx`, `apps/emotiona/studio/src/studio/saved-history/**`, `apps/emotiona/studio/e2e/**`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/16.html). Studio view, steps `return` and `newchat`.

**Outcome** Reopening a saved game brings back its conversation and any waiting proposal.

**Changes for members** Conversations return on the same device. New chat clears one.

The slice covers storage, limits and clearing as designed, for every kind of card the chat has by then, checked like any outside input when read. It also covers a restored proposal that is current only if the game still has the same fingerprint.

**Verify** Test first save, a second account on the same device, two tabs, full or blocked storage, damaged data, 30 days passing, and deleting the game. No key is ever stored.

### Slice 17: Build a game from a description

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 11
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/model/**`

**Outcome** Studio can turn "high volatility, free spins, 8 symbols, 96% RTP" into a valid, playable draft.

The slice covers grid, symbols, awards, reels, lines, Free Spins, target RTP and volatility from existing builders. It also covers what the instant figures leave out, the parts Studio can't build, and evaluation requests for new games.

**Verify** Each sample makes a draft that saves, reopens, plays and passes the existing checks. Test another grid, ways wins, too few and too many symbols, duplicate names, an unsupported feature, and impossible combinations of trigger, grid and symbols.

### Slice 18: Describe a new game in Studio

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 13, Slice 17
- **Touches:** `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/src/studio/host.tsx`, `apps/emotiona/studio/e2e/**`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/18.html). Studio view, steps `describe` and `replace`.

**Outcome** Describing a whole game never overwrites the open one without a clear choice.

**Changes for members** They can create the described game separately, replace the open one, or discard it.

The slice covers the new-game card and its three actions, with the rules for saved and unsaved games from the design.

**Verify** Replace then Undo restores the game exactly. A saved game is unchanged until Save, and its name and revisions stay. Test creating with unsaved changes, a pending edit, and a run in progress.

### Slice 19: Start from a prompt on Home

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 10, Slice 14, Slice 16
- **Touches:** `apps/emotiona/studio/src/studio/home.tsx`, `apps/emotiona/studio/src/studio/home.css`, `apps/emotiona/studio/src/studio/host.tsx`, `apps/emotiona/studio/src/chat/**`, `apps/emotiona/studio/e2e/**`, `docs/emotiona/studio-design/style-guide.md`

Mockup: [Chat placement, revision 4](mockups/emotiona-ai-chat/19.html). Welcome view, option W1 only, steps `w-open`, `w-connect`, `w-type`, `w-send` and `w-create`.

**Outcome** A game can start from a sentence on Home.

**Changes for members** A "Start from a prompt" button beside New game. The created game opens with its conversation, pinned on wide windows.

The slice covers the button in Home's normal, empty, load failure and reopened-draft states, the panel over Home, and the phone sheet. It also covers creating the game and carrying the conversation over.

**Verify** Run the listed steps on desktop and phone with recorded replies, as owner and member. A member's Home is unchanged while the chat is closed to members. Test each Home state, leaving Home during a reply, creating with an unsaved game behind, and Back after creating. New game stays the only main button.

### Slice 20: Open the chat to members

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 4, Slice 5, Slice 12, Slice 19
- **Gates:** the owner completes parts A and D of the owner checklist, the confinement test and a security review of the whole chat pass, and a full live evaluation passes on OpenRouter's default model and on the worker
- **Touches:** `apps/emotiona/api/src/chat/**`, `apps/emotiona/studio/e2e/**`, `docs/plans/evidence/emotiona-ai-chat/**`

**Outcome** Every member can use the finished chat, with both sources working (Decision 10).

**Changes for members** Everything described in the slices above appears at once, in Studio and on Home.

The slice covers:

- The server's default, which now offers the chat to every account.
- The confinement test: at most 8 runs on the owner's included allowance, in the account from part A, of the way of running that the worker uses. It makes the four attempts from [the design](#text-that-carries-instructions), each asked directly and through a hostile symbol name. Without a model, also check from that account which files, networks and local services it can reach. A failure keeps the worker off every deployed site.
- A security review of the whole chat: the server route, stored keys, the OpenRouter connection and the worker.
- The two evaluation reports.

If the default model fails, the owner first chooses another default rule.

**Verify** A new member connects OpenRouter, starts a game from Home, edits it and asks a question. A member never reaches the worker. The owner tests the whole chat on a local Studio, as owner and as member, on desktop and phone. Members on production get it when the owner next promotes a release.

To undo, revert the slice. The chat closes to members, and their stored keys stay until they disconnect.

## Considered and set aside

- **Always propose, or always apply.** The first slows simple edits. The second lets a guess change the game.
- **Trusting the model's "exact" label.** A misread would be applied as if it were asked for.
- **More kinds of exact edit, such as names and Free Spins counts.** Each needs its own fixed form, and Free Spins alone has four counts. They come back as proposals first.
- **Letting the model return a whole game file.** It would choose numbers itself and could change fields nobody mentioned.
- **An inspector tab, only a bar, or only a column.** The owner chose a bar with a pin.
- **A key funded by the owner, or a key kept in the browser.** The owner carries no spending, and OpenRouter advises against browser storage.
- **The worker on the server, or a PC that calls out to the server.** The owner chose the PC, reached over the tailnet.
- **A full-page redirect to OpenRouter.** An unsaved game does not survive leaving the page.
- **Streaming, conversations saved on the server, and a prompt option in the New game dialog.** The first version needs none of them.

## Risks

- **Hostile text reaches the worker's tools.** Only the owner uses the worker until the confinement test in Slice 20 passes, and from then on each command line version is tested before use. Programs on the PC that accept local connections may stay reachable from the worker's account, so having no working tools is the main protection.
- **Antigravity's terms change or are read differently.** The owner's account could be suspended. The assistant design and the off switch limit this (Decision 12). OpenRouter keeps working.
- **The worker is too slow.** Slice 1 shows it before the build, and the owner chooses.
- **Free models are weak, busy or withdrawn.** In the live evaluation the newest one handled 8 of 27 requests, so the default is a paid model. The live list and clear messages help those who choose a free one.
- **The exact check is too strict.** Some plain requests become proposals. That costs one press and is the safe direction. New forms come only with tests.
- **The key store leaks.** Encryption, a separate secret, a prefilled spending limit and an expiry reduce the damage. Someone who controls the running server could still read keys.
- **Figures mislead on games with features.** They carry the estimate label and point to Optimize.
- **Stages break beside a pinned chat.** Slice 14 checks each one at the narrowest width.
- **Shared Studio files are busy.** Several plans edit the shell and the draft host. Check for open pull requests before starting Slices 9, 13, 14, 16, 18 and 19.
