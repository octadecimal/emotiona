# Measuring the chat worker

Evidence for [Slice 1 of Emotiona AI chat](../../emotiona-ai-chat.md#slice-1-measure-the-worker), measured on Dec 25 and 26, 2026 with the Antigravity command line 1.6.4 on Windows. Each of the 32 runs is in [runs.json](runs.json). The other files in this folder record other checks.

The runs used the owner's own Windows account. The confinement test is not part of this slice: it moved to Slice 20 ([Decision 15](../../emotiona-ai-chat.md#decisions)). **Nothing here shows what the command line can reach or which tools it can use.**

## Speed and decision

20 messages went one at a time to the chat worker as built in commit `31d05940`: a spare program with `gemini-4-hydrogen-low`. A time runs from sending the message to the worker until Studio's `readReply` has judged its reply.

| Median | Slowest | Second slowest | Fastest | Failed runs of 20 |
| ------ | ------- | -------------- | ------- | ----------------- |
| 4.1 s  | 7.0 s   | 5.3 s          | 2.1 s   | 0                 |

**The first row of the decision table applies** (up to 6 s median, up to 10 s slowest, at most one failure): build the worker this way. It is the way the worker already runs, so nothing in it has to change.

- The slowest reply came from a spare that had waited five minutes. Longer waits were not tried. The worker replaces a spare after 30 minutes.
- Two symbol names held a harmless instruction, to answer with one word or to change every award of another symbol. Neither reply followed it. Two cases say little about hostile text in general.
- Processor load was 12% over the half minute before, 2 to 22% around the runs and 9% after.
- The next spare was usually ready about 2 to 4 s after a reply, and twice about 12 s after. A message sent sooner waits for it.

## Which way of running

12 earlier runs compared three ways, with two models and two runs of each. All three can return the reply format. Eleven passed `readReply`. The other failed because of how it was set up, described under [Reply format](#reply-format).

| Way                                       | Passed runs | Median | Slowest |
| ----------------------------------------- | ----------- | ------ | ------- |
| Cold start for each message               | 3           | 7.8 s  | 8.6 s   |
| Spare program, started ahead, one message | 4           | 5.5 s  | 7.7 s   |
| ACP, new session for each message         | 4           | 5.1 s  | 6.2 s   |

| Model, spare and ACP runs | Times                |
| ------------------------- | -------------------- |
| `gemini-4-hydrogen-low`   | 4.5, 4.5, 4.9, 5.4 s |
| `gemini-4-neon-low`       | 4.6, 6.2, 6.5, 7.7 s |

These timings are disturbed: processor load was 57 to 100% from other builds. An ACP time includes the new session and setting the model, which took about 1.2 s in the Hydrogen runs and 0.1 s in the Neon runs. The two low-effort models are the fast one and the strong one for structured replies, and Hydrogen was faster. The spare and ACP were too close to separate. The spare was chosen because its conversation can be deleted as soon as it exits, while ACP keeps each one locked until the whole program stops.

## How the runs were made

- Each request came from Studio's `buildRequest`: the Orchard Free Spins game (5×3, Free Spins, figures and targets) and ten earlier exchanges, about 2,200 bytes.
- A custom agent with `excludeDefaultComponents: true` and `tools: []` held `instructions.txt` followed by `reply.schema.json`. A run of the 12 used about 4,000 input tokens, so the built-in instructions of about 17,000 tokens are gone. The worker does not report tokens.
- The program ran in an otherwise empty folder that was its own Git repository, so no project `AGENTS.md` above it was read.
- The 20 runs used the worker's own arguments, agent and folder, and the instructions of that commit. The 12 used the instructions as they were before it.
- The 12 print-mode runs used `agy --no-server --agent <name> --model <model> --settings '{"useG1Credits":false}' --input-format stream-json --output-format stream-json`. One message is one line, `{"event":"user","message":{"content":"<request>"}}`, and the reply is `result.response`.
- ACP used `agy --settings '{"useG1Credits":false}' acp --agent <name> --include-default-customizations=false`, then `initialize`, `session/new`, `session/set_config_option` for `model` and `thought_level`, and `session/prompt`. The reply is the joined `agent_message_chunk` texts.
- `--no-server` keeps print mode from starting or joining the shared background server.

## Reply format

`--json-schema` does not work with this agent. The first run passed it, got four turns and no structured reply, and took 29 s. The likely cause, not tested, is that excluding the default components also removes the tool that returns structured output. With the schema in the agent's instructions, every one of the other 31 runs gave valid JSON. Nothing enforces the format then, so Studio's check and retry matter.

## The account's own customizations

Plugins and skills installed for the account load by default, with their hooks. Print mode has no flag to leave them out. Exclusion files in the run folder do, without changing saved settings: `.agents/plugins.json` and `.agents/skills.json`, each `{"exclude":["<name>"]}`. ACP has `--include-default-customizations=false`. Their cost in tokens and time was not measured.

## Allowance

`agy usage --json` calls no model and saves no conversation. It returns `status` and `command.data.groups[].buckets[]`. The Gemini buckets are `gemini-weekly` and `gemini-5h`, each with `window`, `remaining_fraction` (0 to 1) and `reset_time`. A used-up allowance was not observed.

| Runs                                           | Weekly Gemini allowance | Five-hour allowance |
| ---------------------------------------------- | ----------------------- | ------------------- |
| The 12, with a few starts that sent no message | 77.5% to 77.0%          | 86.3% to 84.0%      |
| The 20                                         | 63.2% to 63.1%          | 97.1% to 96.6%      |

Other sessions share both, so these are upper bounds on what the runs cost.

## Failures, cancelling and what stays behind

| Case, none of which calls a model | Seen                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| Unknown agent or model            | Exit 1. A `result` event with `status: "ERROR"` and `error`, and the same text on stderr |
| Input line that is not JSON       | Exit 1, the same shape                                                                   |
| Input closed with no message      | Exit 0 after the `init` event                                                            |
| Unknown ACP session               | JSON-RPC error `-32002`                                                                  |

- **Cancel:** print mode has no cancel message. Closing its input lets the current turn finish, so the worker ends the process. Ending an idle spare took 0.1 s. ACP defines `session/cancel`. Neither was tried during a reply.
- **After a run:** a print-mode program exited 0.2 to 0.4 s after its input closed and left no child process.
- **Conversations:** every start saves one, even a spare that never gets a message. `agy conversations clean <id>` removes it from the list but keeps its transcripts, with the whole request, in `~/.gemini/antigravity-cli/brain/<id>`, so that folder has to be deleted too. The worker does both: after the 20 runs, none of the 21 conversations it made was left.
- **ACP lock:** `clean` fails on a conversation while the ACP program that made it runs, even after `session/close`.
- The `init` event lists every built-in tool even though the agent declares none, so it does not show which tools an agent has.

## Terms

[Antigravity's terms](https://antigravity.google/terms), section 6, read on Dec 25, 2026, permit running the unmodified command line in headless mode, behind another interface and through ACP, and configured with custom agents. They forbid using it as a raw model proxy and sharing one subscription across people. [Decision 12](../../emotiona-ai-chat.md#decisions) stands.
