# Playing Pocket Lines

The demo game with play money, on your own machine. Run the commands from the repository root with Node 24. They are the same in PowerShell and in a Linux shell.

Once, and again after an update:

```sh
corepack pnpm install
corepack pnpm exec nx run emotiona-consumer:build
```

Then start the server, and the page in a second terminal:

```sh
node apps/mechanaria/server/src/main.ts --data .preview/mechanaria
corepack pnpm exec nx run mechanaria-client:dev
```

Open <http://127.0.0.1:5273>.

| To              | Press                                               |
| --------------- | --------------------------------------------------- |
| Spin            | The round button on the right, or Space             |
| See the end now | The same again while a round is shown               |
| Change the bet  | The arrows beside it                                |
| Come back       | Reload the page. It shows the end of the last round |
| Start all over  | Open the page in a new tab                          |
| Stop            | Ctrl+C in both terminals                            |

You can stop the server in the middle of a round. The page says that it does not answer, and goes on when it is back.

Every round and every amount is in `.preview/mechanaria/journal.ndjson`, one record on each line. Git ignores that folder. Delete it while the server is stopped to forget everybody.

Two copies of this can run side by side. Give each its own `--data` folder, and set `MECHANARIA_SERVER_PORT` (8180) and `MECHANARIA_CLIENT_PORT` (5273) in both of its terminals.

The [server's guide](server/README.md) has its options and its requests. The game itself is [one document](../../libs/mechanaria/games/pocket-lines/game.json).
