"""Trial: package Scenaria's built tree with pnpm's flat install instead of npm's.

Runs Scenaria's own package_release.py in the current folder and replaces only its `npm ci`. The
archive is therefore made, unpacked and smoke-tested by the code that makes today's releases.
Use: package_flat.py <workspace> <folder of package_release.py> <new folder for the result>
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

workspace, scripts, keep = (Path(p).resolve() for p in sys.argv[1:4])
sys.path.insert(0, str(scripts))
import activate  # noqa: E402
import package_release  # noqa: E402

run = subprocess.run


def install(args, **options):
    if args[0] != "npm":
        return run(args, **options)
    deps = Path(options["cwd"])
    flat = deps.parent / "flat"
    run(["corepack", "pnpm", "--filter", "./apps/scenaria", "deploy", "--prod",
         "--node-linker", "hoisted", "--ignore-scripts", "--frozen-lockfile", flat],
        cwd=workspace, check=True)
    links = [p for p in (flat / "node_modules").rglob("*") if p.is_symlink()]
    outside = [str(p) for p in links if p.parent.name != ".bin"]
    print(f"links: {len(links)}, outside a .bin folder: {len(outside)}", *outside[:20], sep="\n")
    for folder in list((flat / "node_modules").rglob(".bin")):
        shutil.rmtree(folder)
    shutil.move(flat / "node_modules", deps / "node_modules")
    return None


subprocess.run = install
sha = os.environ["SOURCE"]
provenance = dict(repository="octadecimal/scenaria", sha=sha, order=1, run=1, attempt=1,
                  node=package_release.command("node", "--version"))
os.environ["GITHUB_SHA"] = sha
# The new layout has no npm lockfile, and nothing reads this one.
Path("package-lock.json").touch()
work = keep / "work"
work.mkdir(parents=True)
archive = keep / "scenaria-dev.zip"
package_release.package(archive, provenance, work)
# Unpack once more for the record, into a folder that stays.
release = keep / "release"
release.mkdir()
activate.unpack(archive, release, provenance)
print(json.dumps(dict(archive=archive.stat().st_size,
                      files=sum(p.is_file() for p in release.rglob("*")))))
