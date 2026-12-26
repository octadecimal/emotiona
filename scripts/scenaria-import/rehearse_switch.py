"""Helpers of rehearse-switch.sh.

  runbook <file> <name>                   Prints the commands that follow `<!-- rehearsed: <name> -->`.
  request <archive>                       Prints the values that deploy.sh needs, as shell assignments.
  change <archive> <new archive> <sha> <orders to add> [broken | fragile | slow]
                                          Copies a release under another commit and a higher order.
                                          A broken one stops while it starts. A fragile one starts,
                                          until the file /var/lib/scenaria-dev/crash-<first digit of its
                                          commit> exists. It works for both layouts. A slow one
                                          answers after some seconds.
"""
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

command, *args = sys.argv[1:]
if command == "runbook":
    path, name = args
    found = re.findall(rf"^<!-- rehearsed: {name} -->\n```sh\n(.*?)^```$", Path(path).read_text("utf-8"), re.M | re.S)
    if len(found) != 1:
        raise SystemExit(f"expected one block named {name}, found {len(found)}")
    print(found[0], end="")
elif command == "request":
    data = Path(args[0]).read_bytes()
    with zipfile.ZipFile(args[0]) as archive:
        provenance = json.loads(archive.read("PROVENANCE.json"))
    print(f"GITHUB_SHA={provenance['sha']}", f"ORDER={provenance['order']}", f"GITHUB_RUN_ID={provenance['run']}",
          f"ATTEMPT={provenance['attempt']}", f"DIGEST={hashlib.sha256(data).hexdigest()}", sep="\n")
elif command == "change":
    source, target, sha, orders, *rest = args
    server = "dist/node/apps/scenaria/hosted/dev/server.js"
    with zipfile.ZipFile(source) as old, zipfile.ZipFile(target, "x") as new:
        provenance = json.loads(old.read("PROVENANCE.json"))
        provenance.update(sha=sha, order=provenance["order"] + int(orders))
        changed = {"REVISION": sha + "\n", "PROVENANCE.json": json.dumps(provenance)}
        if rest == ["broken"]:
            changed[server] = "throw new Error('Broken on purpose');\n"
        if rest == ["fragile"]:
            entry = "dist/node/apps/hosted/dev/server.js"
            real = "../../../apps/scenaria/hosted/dev/server.js"
            if server not in old.namelist():
                real = "./real.js"
                new.writestr("dist/node/apps/hosted/dev/real.js", old.read(entry))
            changed[entry] = (
                "import { existsSync } from 'node:fs';\n"
                f"if (existsSync('/var/lib/scenaria-dev/crash-{sha[0]}')) throw new Error('Crashed on purpose');\n"
                f"await import('{real}');\n")
        if rest == ["slow"]:
            changed["dist/node/apps/hosted/dev/server.js"] = (
                "await new Promise(done => setTimeout(done, 6000));\n"
                "await import('../../../apps/scenaria/hosted/dev/server.js');\n")
        assert set(changed) <= set(old.namelist())
        for entry in old.infolist():
            new.writestr(entry, changed.get(entry.filename) or old.read(entry))
else:
    raise SystemExit(__doc__)
