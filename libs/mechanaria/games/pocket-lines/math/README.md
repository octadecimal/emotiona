# Pocket Lines math package

The math of the demo game: Pocket Lines' symbols, reels, lines and awards with one line win rule, so that every round records which cells won. It pays what plain Pocket Lines pays at every stop.

| File                                 | What it is                                                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| [pocket-lines.tar](pocket-lines.tar) | A seeded `verified` export package, version 3, with its math report and replay evidence                                          |
| [identity.json](identity.json)       | The package's SHA-256 and `mathHash`                                                                                             |
| [facts.json](facts.json)             | The math facts that the client checks the game with. The server derives them from the package, and a test there compares the two |
| [rounds/loss.json](rounds/loss.json) | A recorded round that pays nothing                                                                                               |
| [rounds/win.json](rounds/win.json)   | A recorded round with a win on two lines                                                                                         |

The rounds are the values recorded in the package's `events.ndjson`, laid out for reading. Amounts are millionths of the wager.

## Rebuild

Emotiona's export test [pocket_lines_demo.rs](../../../../emotiona/export/tests/suite/pocket_lines_demo.rs) builds the package and pins its SHA-256. It reads no file here. With `POCKET_LINES_OUT` set, it writes the files above. Run this from the repository root in Bash:

```sh
POCKET_LINES_OUT="$PWD/libs/mechanaria/games/pocket-lines/math" cargo test --locked -p emotiona-export --test suite pocket_lines_demo
corepack pnpm --filter mechanaria-pocket-lines exec prettier --write math
```

Or in PowerShell:

```powershell
$env:POCKET_LINES_OUT = "$PWD/libs/mechanaria/games/pocket-lines/math"
cargo test --locked -p emotiona-export --test suite pocket_lines_demo
Remove-Item Env:POCKET_LINES_OUT
corepack pnpm --filter mechanaria-pocket-lines exec prettier --write math
```

When the bytes change on purpose, the test writes the files and then fails on the old pin. Put the new SHA-256 in the test, the new `mathHash` wherever the game pins it, and the facts that the server's test expects in `facts.json`.
