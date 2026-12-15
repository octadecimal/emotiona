"""Check recorded v3 HTTP exchanges and arithmetic vectors against the oracle."""

from jsonschema import ValidationError

from contract_support import BUNDLE_LIMIT, HERE, REQUEST_LIMIT, RESPONSE_LIMIT, VERSIONS, legacy, load, shape
from reel_oracle import ContractError, Reels, digest, forecast, message, require, stops, ticket
from run_oracle import (
    bundle, canonical_input, compare, detail, fingerprint, forecast_fingerprint, forecast_input,
    nested, plan, replay, run, search, swapped,
)

ROUTES = {
    "forecast": ("ForecastRequest", "Forecast"),
    "plan": ("RunSpec", "Plan"),
    "runs": ("RunSpec", "Run"),
    "detail": ("DetailRequest", "Detail"),
    "swaps": ("SwapRequest", "SwapResult"),
    "search": ("SearchRequest", "Search"),
    "compare": ("CompareRequest", "Compare"),
    "export": ("ExportRequest", "Bundle"),
    "replay": ("Bundle", "ReplayResult"),
}
STATUS = dict(legacy.STATUS, stale_run=409)


def check_tuple(value, path, code):
    require(isinstance(value, dict) and value == VERSIONS and all(type(n) is int for n in value.values()),
            code, path)


def check_versions(operation, body):
    if not isinstance(body, dict):
        return
    if operation == "compare":
        for side in ("active", "baseline"):
            member = body.get(side)
            if not isinstance(member, dict):
                continue
            version = member.get("apiVersion")
            require(type(version) is int and version in (1, 2, 3),
                    "unsupported_api_version", f"/{side}/apiVersion")
            spec = member.get("spec")
            if isinstance(spec, dict) and version == 3:
                check_tuple(spec.get("versions"), f"/{side}/spec/versions", "unsupported_api_version")
            if isinstance(spec, dict) and version == 2:
                require(spec.get("versions") == legacy.VERSIONS, "unsupported_api_version",
                        f"/{side}/spec/versions")
        return
    wrapped = operation in ("detail", "swaps", "search", "export", "replay")
    spec = body.get("spec") if wrapped else body
    code = "unsupported_bundle_version" if operation == "replay" else "unsupported_api_version"
    if operation == "replay":
        require(type(body.get("bundleVersion")) is int and body["bundleVersion"] == 3, code, "/bundleVersion")
        submitted_plan = body.get("plan")
        if isinstance(submitted_plan, dict) and isinstance(submitted_plan.get("forecast"), dict):
            check_tuple(submitted_plan["forecast"].get("versions"), "/plan/forecast/versions", code)
    if isinstance(spec, dict):
        prefix = "/spec" if wrapped else ""
        check_tuple(spec.get("versions"), prefix + "/versions", code)
        if operation != "forecast":
            require(spec.get("poolSize") != 0, "empty_pool", prefix + "/poolSize")
            if "fitBasis" in spec and isinstance(spec.get("quotas"), dict):
                require(spec["quotas"].get("mode") == "explicit", "invalid_fit_basis", prefix + "/fitBasis")


def dispatch(request):
    version, operation = request["path"].split("/")[-2:]
    require(version == "v3" and operation in ROUTES, "unsupported_api_version", None)
    require(request.get("contentType", "application/json") == "application/json", "unsupported_media_type", None)
    raw = (request["rawBody"] if "rawBody" in request else legacy.compact(request["body"])).encode("utf-8")
    body = legacy.parse(raw, BUNDLE_LIMIT if operation == "replay" else REQUEST_LIMIT)
    check_versions(operation, body)
    try:
        # Give a typed rejection to a well-formed attempted edited source.
        if operation == "search" and isinstance(body, dict) and body.get("swaps"):
            shape("Swaps", body["swaps"])
            shape("SearchRequest", dict(body, swaps=[]))
            raise ContractError("edited_source", "/swaps")
        shape(ROUTES[operation][0], body)
    except ValidationError as exc:
        pointer = legacy.pointer(exc.absolute_path)
        code = "invalid_model" if "/model" in pointer else "invalid_run_spec"
        raise ContractError(code, pointer) from exc

    if operation == "forecast":
        result = forecast(body["model"])
    elif operation == "plan":
        result = plan(body)
    elif operation == "runs":
        result = run(body)
    elif operation == "detail":
        result = detail(body)
    elif operation == "search":
        result = search(body)
    elif operation == "compare":
        result = compare(body)
    else:
        original = nested("/spec", run, body["spec"])
        result = {"swaps": swapped, "export": bundle, "replay": replay}[operation](body, original)
    legacy.body_fits(result, BUNDLE_LIMIT if operation == "export" else RESPONSE_LIMIT)
    shape(ROUTES[operation][1], result)
    return result


def evaluated(request):
    try:
        return dict(status=200, body=dispatch(request))
    except ContractError as exc:
        status = (404 if exc.code == "unsupported_api_version" and exc.path is None
                  else 422 if exc.code == "unsupported_api_version" else STATUS.get(exc.code, 422))
        result = dict(error=dict(code=exc.code, path=exc.path, message=exc.code.replace("_", " ").capitalize(),
                                 **exc.fields))
        shape("ErrorResponse", result)
        return dict(status=status, body=result)


def check_examples(examples):
    assert len({example["name"] for example in examples}) == len(examples)
    for example in examples:
        actual = evaluated(example["request"])
        expected = example["response"]
        assert actual["status"] == expected["status"], (example["name"], actual)
        if actual["status"] == 200:
            operation = example["request"]["path"].split("/")[-1]
            shape(ROUTES[operation][1], expected["body"])
            assert actual["body"] == expected["body"], example["name"]
        else:
            shape("ErrorResponse", expected["body"])
            # Services may give a more specific recovery message.
            actual = actual["body"]["error"]
            expected = expected["body"]["error"]
            assert {k: v for k, v in actual.items() if k != "message"} == {
                k: v for k, v in expected.items() if k != "message"}, example["name"]


def check_vectors(vectors, examples):
    named = {e["name"]: e for e in examples}
    for vector in vectors["blocks"]:
        domain, seed, lane, attempt = (int(vector[key]) for key in ("domain", "seed", "lane", "attempt"))
        assert message(domain, seed, lane, attempt).hex() == vector["bytesHex"]
        assert digest(domain, seed, lane, attempt).hex() == vector["sha256"]
    for vector in vectors["tickets"]:
        try:
            index, attempt = ticket(vector["bound"], (int(word) for word in vector["words"]))
        except ContractError as exc:
            assert exc.code == vector["error"]
        else:
            assert [index, attempt] == vector["result"]
    for vector in vectors["stops"]:
        assert list(stops(vector["lengths"], vector["domain"], int(vector["seed"]))) == vector["indices"]
    for vector in vectors["canonical"]:
        exported = named[vector["example"]]["response"]["body"]
        spec, quotas, swaps = exported["spec"], exported["plan"]["quotas"], exported["swaps"]
        assert canonical_input(spec, quotas, swaps).hex() == vector["runBytesHex"]
        assert fingerprint(spec, quotas, swaps) == vector["fingerprint"] == exported["fingerprint"]
        assert forecast_input(spec["versions"], spec["model"]).hex() == vector["forecastBytesHex"]
        assert forecast_fingerprint(spec["versions"], spec["model"]) == vector["forecastHash"]
    for vector in vectors["grids"]:
        request = named[vector["example"]]["request"]["body"]
        actual = detail(request)
        assert actual == vector["detail"]
        assert actual["stops"] == list(stops(Reels(request["spec"]["model"]).lengths, 0, actual["seed"]))
    for vector in vectors["distributions"]:
        actual = named[vector["example"]]["response"]["body"]
        assert [[point["key"], point["mass"]] for point in actual["entries"]] == vector["masses"]
        for field in ("denominator", "expectedRtp", "hitRate", "multiLineHitRate"):
            assert actual[field] == vector[field]
    for vector in vectors["arrangements"]:
        actual = named[vector["example"]]["response"]["body"]
        assert [row["swap"] for row in actual["trials"]] == vector["swaps"]
        assert [[point["mass"] for point in row["estimate"]["supply"]] for row in actual["trials"]] == vector["trialMasses"]
        assert [step["index"] for step in actual["finalists"]] == vector["finalists"]
        assert actual["selected"]["index"] == vector["selected"]


def main():
    examples, vectors = (load(HERE / f"{name}.json") for name in ("examples", "vectors"))
    check_examples(examples)
    check_vectors(vectors, examples)
    print(f"Validated {len(examples)} exchanges and {sum(map(len, vectors.values()))} independent vectors")


if __name__ == "__main__":
    main()
