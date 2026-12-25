"""Shared wire and selection primitives from the independent v2 contract."""

import importlib.util
import json
from functools import lru_cache
from pathlib import Path
import sys

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

HERE = Path(__file__).resolve().parent
V2 = HERE.parents[1] / "symbol-model/v2"
V1 = HERE.parents[1] / "solar-ridge/service"


def _load_v2():
    # The v2 reference imports its sibling oracle by script-local module name.
    spec = importlib.util.spec_from_file_location("symbol_contract_v2", V2 / "validate.py")
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(V2))
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path.pop(0)
    return module


legacy = _load_v2()
grid_rules = sys.modules["oracle"]
VERSIONS = {"api": 3, "engine": 3, "estimator": 1, "fitter": 1}
REQUEST_LIMIT, RESPONSE_LIMIT, BUNDLE_LIMIT = (
    legacy.REQUEST_LIMIT, legacy.RESPONSE_LIMIT, legacy.BUNDLE_LIMIT
)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def schema_registry():
    schemas = [load(directory / "schema.json") for directory in (V1, V2, HERE)]
    for schema in schemas:
        Draft202012Validator.check_schema(schema)
    registry = Registry().with_resources((s["$id"], Resource.from_contents(s)) for s in schemas)
    return registry, schemas[-1]["$id"]


def shape(name, body):
    registry, identifier = schema_registry()
    legacy.WireValidator({"$ref": f"{identifier}#/$defs/{name}"}, registry=registry).validate(body)
