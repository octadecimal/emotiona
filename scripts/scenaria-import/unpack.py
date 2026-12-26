"""Unpack a release with the receiver's own code. Use: unpack.py <release folder> <archive> <new folder>"""
import json
from pathlib import Path
import sys
import zipfile

folder, archive, target = sys.argv[1:]
sys.path.insert(0, folder)
import activate  # noqa: E402

with zipfile.ZipFile(archive) as z:
    provenance = json.loads(z.read("PROVENANCE.json"))
Path(target).mkdir()
activate.unpack(archive, Path(target), provenance)
