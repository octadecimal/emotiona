# Chat worker

The worker answers the owner's chat messages with the owner's own subscription.
It runs on the owner's PC, takes a message from the Emotiona service and gives it
to the unmodified Antigravity command line, `agy`. The service asks it only for
the root account.

It has a Cargo workspace and lockfile of its own, and is never part of a release.

## Start it beside a local Studio

Install `agy` and sign in with it once. Then, from the repository root:

```sh
node apps/emotiona/chat-worker/start.mts
```

This starts the worker and the local service together, connected to each other.
It uses the accounts in `target/local-data`, or in `EMOTIONA_DATA_DIR` when set.
Start Studio in a second terminal as the [root README](../../../README.md#run-studio)
describes, and use the root account. Ctrl+C stops both.

| Command | Starts |
| --- | --- |
| `node apps/emotiona/chat-worker/start.mts` | The worker and the service |
| `node apps/emotiona/chat-worker/start.mts --only` | The worker alone |
| `node apps/emotiona/chat-worker/start.mts <command>` | The worker and that command, such as a copy of the service |

A worker that already runs is used as it is, and is left running.

To send one message without the interface, use the [chat command](../../../scripts/chat/README.md):

```sh
node scripts/chat/send.ts --user root --source subscription "make 5 cherries pay 10x"
```

## Turn it off

Stop it with Ctrl+C, or close its window. That works at once: a reply in progress
ends, and the chat says that the PC isn't reachable.

## Settings

The worker reads these from its environment. None is required.

| Setting | Default | Meaning |
| --- | --- | --- |
| `EMOTIONA_CHAT_WORKER_MODEL` | `gemini-4-hydrogen-low` | The model, as `agy models` names it |
| `EMOTIONA_CHAT_WORKER_WAY` | `spare` | `spare` keeps one program started for the next message. `cold` starts one for each message, which is slower |
| `EMOTIONA_CHAT_WORKER_SECONDS` | `55` | How long a message may take, from 1 to 65. The worker then ends the program and all it started |
| `EMOTIONA_CHAT_WORKER_ADDR` | `127.0.0.1:43190` | The local address to listen on |
| `EMOTIONA_CHAT_WORKER_TAILNET_ADDR` | unset, off | This PC's tailnet address and a port, to listen there too |
| `EMOTIONA_CHAT_WORKER_COMMAND` | `agy` | The command line program |
| `EMOTIONA_CHAT_WORKER_HOME` | `%LOCALAPPDATA%\emotiona-chat-worker`, or `~/.local/state/emotiona-chat-worker` | The worker's own folder |
| `EMOTIONA_CHAT_WORKER_SECRET` | the file `secret` in that folder, made at the first start | At least 32 characters without spaces |

The service needs two of its own, which `start.mts` sets. Without them the
subscription is off. The [service's guide](../api/README.md#environment) describes them.

## What the chat says

The worker takes one message at a time and reads the allowance after every failed one.

| State | Cause |
| --- | --- |
| Off | The worker doesn't answer. It is stopped, or the PC is off |
| Busy | It is answering another message |
| Slow | The message ran out of time |
| Out of quota | A message failed and the allowance is used up. It never uses paid credits |
| Failed | Anything else, such as a wrong secret or a signed-out command line |
| Too old | The worker is older than the service. Update it as [below](#start-it-with-the-pc) |
| Untested version | `agy` has a version nobody tested here. The worker still answers. Once it works, add the version to `TESTED` in `src/command_line.rs` |

The worker's window shows one line for each message with its time and result,
and never its text.

## What it leaves behind

Each message gets a new program, a new empty folder and a new conversation. The
worker deletes the conversation afterwards. It notes the conversation before it
sends the message, so after a crash the next start deletes it. While an old
conversation can't be deleted, the worker answers nothing. Your own
conversations, settings and sign-in stay as they are.

`agy` may make a conversation shortly before it says which one. A worker that is
killed in that moment, not stopped, leaves one that nothing deletes. It holds no
message, as none was sent yet.

`agy` runs in your own Windows account with the rights you have, and its tools are not
locked. The worker's instructions ask for a reply only, but nothing enforces
that.

## Start it with the PC

This keeps a copy outside the repository and starts it, minimized, when you sign
in to Windows. In PowerShell, from the repository root, with the worker stopped:

```powershell
cargo build --locked --release --bin emotiona-chat-worker --manifest-path apps/emotiona/chat-worker/Cargo.toml --target-dir target/chat-worker
$folder = (New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\emotiona-chat-worker").FullName
Copy-Item target/chat-worker/release/emotiona-chat-worker.exe $folder
$link = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Startup'))\Emotiona chat worker.lnk")
$link.TargetPath = "$folder\emotiona-chat-worker.exe"
$link.WorkingDirectory = $folder
$link.WindowStyle = 7
$link.Save()
Invoke-Item "$([Environment]::GetFolderPath('Startup'))\Emotiona chat worker.lnk"
```

Repeat the first three lines to update it. To undo, close its window and delete
the shortcut from the folder that `shell:startup` opens. Settings for this copy
are Windows user variables, set with
`[Environment]::SetEnvironmentVariable('EMOTIONA_CHAT_WORKER_MODEL', '...', 'User')`
before it starts.

## Let a server reach it

Only production may use the worker, never dev. Set up the network rule before
the worker listens.

1. In the tailnet policy, make sure no rule lets another device reach this PC on
   TCP 43190, such as one with `"dst": ["*"]`. Then add
   `{ "src": ["<server>"], "dst": ["<this PC>"], "ip": ["tcp:43190"] }` to `grants`.
2. In an administrator's PowerShell, let the server through Windows Firewall:

   ```powershell
   New-NetFirewallRule -DisplayName 'Emotiona chat worker' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 43190 -RemoteAddress <server's tailnet address>
   ```

3. Set the address and start the worker again:

   ```powershell
   [Environment]::SetEnvironmentVariable('EMOTIONA_CHAT_WORKER_TAILNET_ADDR', "$(tailscale ip -4):43190", 'User')
   ```

   It waits for Tailscale when that starts later.
4. From the server, `curl -s -o /dev/null -w '%{http_code}\n' http://<this PC's tailnet address>:43190/v1/state`
   prints `401`. From any other device it must not connect.
5. When production runs a release that knows the worker, add these two lines to
   production's `secrets.env` and restart its service. The secret is in the file
   `secret` in the worker's folder.

   ```text
   EMOTIONA_CHAT_WORKER_URL=http://<this PC's tailnet address>:43190
   EMOTIONA_CHAT_WORKER_SECRET=<the secret>
   ```

To undo, remove both lines and restart the service, then unset the address,
start the worker again and remove the two rules.

## Work on it

The tests use a stand-in for `agy`, so they never run a model.

```sh
corepack pnpm exec nx run-many -p emotiona-chat-worker -t format,lint,typecheck,test
```

CI runs them on Linux. Run them on Windows too after changing how a program is
ended. A change to the worker alone gets no version. The messages it exchanges
with the service are the [chat contract's](../../../libs/emotiona/contract/chat/README.md).
