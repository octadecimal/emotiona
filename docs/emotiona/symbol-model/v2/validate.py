"""Validate the published examples with an independent, fixture-sized oracle."""

import base64
from collections import Counter, defaultdict
from copy import deepcopy
from fractions import Fraction as Q
from functools import lru_cache
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import struct

from jsonschema import Draft202012Validator, ValidationError, validators
from referencing import Registry, Resource

from oracle import (
    CLASSIC, MASK32, VERSIONS, ContractError, Evaluator, complexity, digest,
    forecast, masses, mix32, rat, require, shuffle, symbols, tickets,
)

HERE = Path(__file__).parent
REQUEST_LIMIT = 65_536
RESPONSE_LIMIT = 8_388_608
BUNDLE_LIMIT = 16_777_216
RTP_TOLERANCE = Q(1, 10)
V1_KEYS = [Q(n, 2) for n in (0, 1, 3, 6, 14, 28, 64, 130, 300)]
WireValidator = validators.extend(
    Draft202012Validator,
    type_checker=Draft202012Validator.TYPE_CHECKER.redefine("integer", lambda _, value: type(value) is int),
)


def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def parse(raw, limit):
    require(len(raw) <= limit, "request_too_large", "")

    def unique_object(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), "malformed_json", "")
        return result

    def reject_constant(_):
        raise ContractError("malformed_json", "")

    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                           parse_constant=reject_constant)
        compact(value).encode("utf-8")
        return value
    except (UnicodeError, ValueError, RecursionError) as exc:
        if isinstance(exc, ContractError):
            raise
        raise ContractError("malformed_json", "") from exc


def body_fits(value, limit):
    require(len(compact(value).encode("utf-8")) <= limit, "response_too_large", None)


def pack_values(width, values):
    return base64.b64encode(b"".join(struct.pack(">" + width, n) for n in values)).decode("ascii")


def unpack_values(width, encoded):
    try:
        raw = base64.b64decode(encoded, validate=True)
        assert base64.b64encode(raw).decode("ascii") == encoded
        return [n for (n,) in struct.iter_unpack(">" + width, raw)]
    except (ValueError, struct.error) as exc:
        raise AssertionError("invalid packed values") from exc


def keyed(counts):
    return [dict(key=rat(k), count=n) for k, n in sorted(counts.items())]


def read_counts(entries):
    keys = [Q(e["key"]) for e in entries]
    require(keys == sorted(set(keys)) and [rat(k) for k in keys] == [e["key"] for e in entries],
            "invalid_quotas", "/quotas/counts")
    return dict(zip(keys, (e["count"] for e in entries)))


def metrics(counts, keys):
    count = sum(counts.values())
    payout = sum(k * n for k, n in counts.items())
    second = sum(k * k * n for k, n in counts.items())
    return dict(counts=[counts.get(k, 0) for k in keys], count=count, payout=rat(payout),
                rtpPercent=rat(100 * payout / count) if count else None,
                hitPercent=rat(Q(100 * (count - counts.get(Q(0), 0)), count)) if count else None,
                variance=rat(second / count - (payout / count)**2) if count else None)


def sigma_within(lhs, rhs):
    # Square the inequality only after checking the sign of the side being squared.
    difference = lhs + rhs - Q(1, 20)**2
    return difference <= 0 or difference**2 <= 4 * lhs * rhs


def checks(chosen, quotas, spec, target_variance):
    measured = metrics(chosen, sorted(chosen))
    rtp, hit, variance = (measured[k] for k in ("rtpPercent", "hitPercent", "variance"))
    return dict(rtp=rtp is not None and abs(Q(rtp) - Q(spec["rtpMicros"], 10**6)) <= RTP_TOLERANCE,
                hitRate=hit is not None and abs(Q(hit) - Q(spec["hitMicros"], 10**6)) <= Q(1, 10),
                volatility=variance is not None and sigma_within(Q(variance), Q(target_variance)),
                poolSize=measured["count"] == spec["poolSize"],
                quotas=all(chosen.get(k, 0) == n for k, n in quotas.items()))


@lru_cache(maxsize=32)
def cached_forecast(model_json, domain=1, size=100_000):
    return forecast(json.loads(model_json), domain, size)


def forecast_for(model, domain=1, size=100_000):
    return cached_forecast(compact(model), domain, size)


def bracket(left, right, mean):
    if left == right:
        return Q(1), Q(0)
    upper = (mean - left) / (right - left)
    return 1 - upper, upper


def profile_shares(support, mean):
    left = max(k for k in support if k <= mean)
    right = min(k for k in support if k >= mean)
    a, b = bracket(left, right, mean)
    low = defaultdict(Q, {left: a})
    low[right] += b
    sides = [{k: n for k, n in support.items() if predicate(k)}
             for predicate in (lambda k: k < mean, lambda k: k > mean)]
    if not all(sides):
        return low, low, low
    totals = [sum(side.values()) for side in sides]
    centers = [sum(k * n for k, n in side.items()) / total for side, total in zip(sides, totals)]
    shares = bracket(*centers, mean)
    high = defaultdict(Q, {k: share * Q(n, total)
                          for side, total, share in zip(sides, totals, shares)
                          for k, n in side.items()})
    medium = {k: (low[k] + high[k]) / 2 for k in support}
    return low, medium, high


def repair(counts, goal):
    residual = goal - sum(k * n for k, n in counts.items())
    for _ in range(8):
        best = None
        for source, available in counts.items():
            if source == 0 or not available:
                continue
            for destination in counts:
                delta = destination - source
                if destination == 0 or delta * residual <= 0:
                    continue
                ideal = max(Q(1), min(Q(available), residual / delta))
                for moved in {int(ideal), ceil(ideal)}:
                    error = abs(residual - moved * delta)
                    candidate = (error, moved, source, destination)
                    if error < abs(residual) and (best is None or candidate < best):
                        best = candidate
        if best is None:
            return counts, False
        _, moved, source, destination = best
        counts[source] -= moved
        counts[destination] += moved
        residual -= moved * (destination - source)
    return counts, residual != 0


def fit(spec, odds):
    evidence = masses(odds)
    pool = spec["poolSize"]
    goal = Q(pool * spec["rtpMicros"], 100_000_000)
    tolerance = pool * RTP_TOLERANCE / 100
    hits = int(Q(pool * spec["hitMicros"], 100_000_000) + Q(1, 2))
    losses = pool - hits
    empty = dict.fromkeys(evidence, 0)
    empty[Q(0)] = losses
    error = "insufficient_sample_support" if odds["method"] == "estimated" else "infeasible_targets"
    if losses and not evidence[Q(0)]:
        require(False, "infeasible_targets" if odds["everyGridPays"] else error, "/hitMicros")
    if not hits:
        require(goal == 0, "infeasible_targets", "/rtpMicros")
        return empty, True, False
    support = {k: n for k, n in evidence.items() if k and n}
    require(bool(support), error, "/hitMicros")
    mean = min(max(goal / hits, min(support)), max(support))
    require(abs(hits * mean - goal) <= tolerance, error, "/rtpMicros")
    previous = None
    previous_variance = None
    profiles = {}
    for name, shares in zip(("low", "medium", "high"), profile_shares(support, mean)):
        desired = {k: hits * shares.get(k, Q(0)) for k in support}
        counts = {k: int(value) for k, value in desired.items()}
        for k in sorted(desired, key=lambda k: (counts[k] - desired[k], k))[:hits - sum(counts.values())]:
            counts[k] += 1
        counts, exhausted = repair(counts, goal)
        counts = empty | counts
        variance = Q(metrics(counts, sorted(counts))["variance"])
        passes = abs(sum(k * n for k, n in counts.items()) - goal) <= tolerance
        if previous is not None and (not passes or variance < previous_variance):
            counts, exhausted = previous
        elif passes:
            previous, previous_variance = (counts, exhausted), variance
        profiles[name] = counts, exhausted
    selected, exhausted = profiles[spec["volatility"]]
    return selected, sum(selected == counts for counts, _ in profiles.values()) > 1, exhausted


def supply(odds, quotas):
    evidence = masses(odds)
    ratios = []
    for key, count in sorted(quotas.items()):
        if count:
            mass = evidence.get(key, 0)
            known = odds["method"] == "exact" or (key == 0 and odds["everyGridPays"])
            require(mass > 0, "unsupplied_quota", "/quotas", key=rat(key),
                    support="impossible" if known else "unseen")
            ratios.append((Q(count * int(odds["denominator"]), mass), -key))
    ratio, negative_key = max(ratios)
    require(ceil(ratio).bit_length() <= 2048, "estimate_overflow", "/quotas")
    return ratio, -negative_key


def check_spec(spec):
    require(spec["seed"] + max(spec["budget"] - 1, 0) <= MASK32, "seed_range_overflow", "/budget")
    complexity(spec["model"], spec["budget"])


def plan(spec):
    check_spec(spec)
    model = spec["model"]
    odds = forecast_for(model)
    override = spec["quotas"]
    basis = spec.get("fitBasis")
    fit_odds = odds
    if basis:
        source = deepcopy(model)
        weights = [w["id"] for w in basis["weights"]]
        require(weights == [s["id"] for s in symbols(source)], "invalid_fit_basis", "/fitBasis/weights")
        weight_map = {w["id"]: w["weight"] for w in basis["weights"]}
        for s in source["symbols"]:
            s["weight"] = weight_map[s["id"]]
        complexity(source, spec["budget"])
        fit_odds = forecast_for(source)
    if override["mode"] == "explicit":
        explicit = read_counts(override["counts"])
        require(sum(explicit.values()) == spec["poolSize"], "invalid_quota_total", "/quotas/counts")
        if basis:
            require(keyed(explicit) == basis["quotas"], "invalid_fit_basis", "/fitBasis/quotas")
        # Give an explicit positive unsupported key its specific recovery reason.
        supply(fit_odds, explicit)
        require(explicit.keys() == masses(fit_odds).keys(), "invalid_quotas", "/quotas/counts")
    else:
        require(not basis, "invalid_fit_basis", "/fitBasis")
        explicit = None
    fitted, coincident, exhausted = fit(spec, fit_odds)
    allocation = fitted if explicit is None else explicit
    ratio, limiting = supply(odds, allocation)
    quotas = {k: allocation.get(k, 0) for k in masses(odds)}
    keys = sorted(quotas)
    projected = metrics(quotas, keys)
    target_variance = metrics(fitted, sorted(fitted))["variance"]
    goal = Q(spec["poolSize"] * spec["rtpMicros"], 100_000_000)
    residual = Q(projected["payout"]) - goal
    return dict(forecast=odds, quotas=keyed(quotas), targetVariance=target_variance,
                keepPercent=rat(Q(100 * spec["poolSize"], spec["budget"])) if spec["budget"] else None,
                estimatedDraws=str(ceil(ratio)), limitingKey=rat(limiting), projected=projected,
                fitResidual=rat(Q(metrics(fitted, sorted(fitted))["payout"]) - goal),
                projectedResidual=rat(residual), coincident=coincident, fitExhausted=exhausted,
                projectedChecks=checks(quotas, quotas, spec, target_variance))


def retention(draws, quotas, seed):
    by_key = defaultdict(list)
    fill = {}
    for i, key in enumerate(draws):
        wanted = quotas.get(key, 0)
        if wanted and len(by_key[key]) < wanted:
            by_key[key].append(seed + i)
            if len(by_key[key]) == wanted:
                fill[key] = i + 1
    ids = [value for key in sorted(by_key) for value in by_key[key]]
    return Counter({k: len(v) for k, v in by_key.items()}), fill, shuffle(ids, seed)


def run(spec):
    planned = plan(spec)
    evaluator = Evaluator(spec["model"])
    quotas = read_counts(planned["quotas"])
    draws = [evaluator.key(evaluator.raw(evaluator.grid(seed)))
             for seed in range(spec["seed"], spec["seed"] + spec["budget"])]
    candidates = Counter(draws)
    keys = sorted(candidates.keys() | quotas.keys())
    assert len(keys) <= 1024
    indices = {k: i for i, k in enumerate(keys)}
    chosen, fill, ids = retention(draws, quotas, spec["seed"])
    complete = len(fill) == sum(n > 0 for n in quotas.values())
    return dict(plan=planned, keys=list(map(rat, keys)),
                drawKeys=pack_values("H", (indices[k] for k in draws)),
                shuffledSeeds=pack_values("I", ids), keyFillAt=[fill.get(k) for k in keys],
                lastFillAt=max(fill.values()) if complete else None,
                candidates=metrics(candidates, keys), retained=metrics(chosen, keys),
                checks=checks(chosen, quotas, spec, planned["targetVariance"]))


def fingerprint(spec, quotas, swaps):
    canonical = deepcopy(spec)
    canonical["model"]["symbols"] = [{k: s[k] for k in ("id", "weight", "tiers")}
                                     for s in symbols(spec["model"])]
    raw = compact(dict(spec=canonical, quotas=quotas, swaps=swaps)).encode("utf-8")
    return sha256(b"emotiona-symbol-v2\0" + raw).hexdigest()


def apply_swaps(order, draws, seed, swaps, prefix=""):
    positions = {value: index for index, value in enumerate(order)}
    order = order[:]
    for i, pair in enumerate(swaps):
        old, new = pair["retainedSeed"], pair["replacementSeed"]
        require(old in positions and new not in positions and seed <= new < seed + len(draws)
                and draws[old - seed] == draws[new - seed], "invalid_swap", f"{prefix}/swaps/{i}")
        position = positions.pop(old)
        positions[new] = position
        order[position] = new
    return order


def unpack_run(original):
    keys = list(map(Q, original["keys"]))
    draws = [keys[i] for i in unpack_values("H", original["drawKeys"])]
    order = unpack_values("I", original["shuffledSeeds"])
    return draws, order


def swapped(request, original, prefix=""):
    spec, swaps = request["spec"], request["swaps"]
    draws, order = unpack_run(original)
    order = apply_swaps(order, draws, spec["seed"], swaps, prefix)
    return dict(shuffledSeeds=pack_values("I", order),
                fingerprint=fingerprint(spec, original["plan"]["quotas"], swaps))


def title_check(title):
    require(title.strip() and len(title.encode("utf-16-le")) <= 1024, "invalid_run_spec", "/title")


def nested(prefix, function, *args):
    try:
        return function(*args)
    except ContractError as exc:
        if exc.path is None:
            raise
        raise ContractError(exc.code, prefix + exc.path, **exc.fields) from exc


def bundle(request, original):
    title_check(request["title"])
    return dict(**request, **swapped(request, original), bundleVersion=2, checks=original["checks"], plan=original["plan"],
                kind="pool" if all(original["checks"].values()) else "diagnostic")


def detail(spec, seed):
    nested("/spec", check_spec, spec)
    require(spec["seed"] <= seed < spec["seed"] + spec["budget"], "seed_out_of_range", "/seed")
    evaluator = Evaluator(spec["model"])
    cells = evaluator.grid(seed)
    return dict(seed=seed, cells=[evaluator.syms[s]["id"] for s in cells],
                awards=evaluator.explanation(cells), stakes=evaluator.stakes,
                key=rat(evaluator.key(evaluator.raw(cells))))


def trial_record(model, source_quotas, domain, size):
    odds = forecast_for(model, domain, size)
    try:
        ratio, limiting = supply(odds, source_quotas)
    except ContractError as exc:
        if exc.code in ("unsupplied_quota", "estimate_overflow"):
            return None, None
        raise
    record = dict(weights=[dict(id=s["id"], weight=s["weight"]) for s in symbols(model)],
                  method=odds["method"], estimatedDraws=str(ceil(ratio)),
                  limitingKey=rat(limiting), score=rat(sum(source_quotas.values()) / ratio))
    return ratio, record


def search(spec):
    require(spec["budget"] >= spec["poolSize"], "budget_below_pool", "/budget")
    current = plan(spec)
    source = spec["model"]
    quotas = read_counts(current["quotas"])
    models = [source]
    for s in symbols(source):
        for sign in (-1, 1):
            w = s["weight"] + sign * ceil(Q(s["weight"], 10))
            if not 1 <= w <= 10_000:
                continue
            proposal = deepcopy(source)
            next(p for p in proposal["symbols"] if p["id"] == s["id"])["weight"] = w
            try:
                complexity(proposal, spec["budget"])
            except ContractError:
                continue
            models.append(proposal)
    trials = []
    ranked = []
    for i, proposal in enumerate(models):
        ratio, record = trial_record(proposal, quotas, 2, 25_000)
        weights = [dict(id=s["id"], weight=s["weight"]) for s in symbols(proposal)]
        trials.append(dict(index=i, weights=weights, estimate=record))
        if i and ratio is not None:
            ranked.append((ratio, i))
    baseline_ratio, baseline = trial_record(source, quotas, 1, 100_000)
    selected = dict(index=0, estimate=baseline)
    finalists = []
    for _, i in sorted(ranked)[:3]:
        ratio, record = trial_record(models[i], quotas, 1, 100_000)
        finalists.append(dict(index=i, estimate=record))
        if ratio is not None and (ratio, i) < (baseline_ratio, selected["index"]):
            baseline_ratio, selected = ratio, dict(index=i, estimate=record)
    original_weights = [dict(id=s["id"], weight=s["weight"]) for s in symbols(source)]
    basis = spec.get("fitBasis", dict(weights=original_weights, quotas=current["quotas"]))
    variant = dict(spec, model=models[selected["index"]], fitBasis=basis,
                   quotas=dict(mode="explicit", counts=basis["quotas"]))
    return dict(trials=trials, source=baseline, finalists=finalists,
                selected=dict(**selected, spec=variant))


def compare_side(side, prefix):
    spec = side["spec"]
    if side["apiVersion"] == 2:
        original = nested(prefix + "/spec", run, spec)
        draws, order = unpack_run(original)
        quotas = read_counts(original["plan"]["quotas"])
        estimated_draws = original["plan"]["estimatedDraws"]
        method = original["plan"]["forecast"]["method"]
        last_fill = original["lastFillAt"]
    else:
        # The fixed-quota v1 fixture uses a binary-exact threshold table.
        assert spec["quotas"]["mode"] == "fixed", "fixture oracle expects fixed v1 comparison quotas"
        limits = spec["thresholds"]
        require(limits == sorted(limits) and limits[-1] == 1, "invalid_run_spec", f"{prefix}/spec/thresholds")
        require(spec["seed"] + max(spec["budget"] - 1, 0) <= MASK32,
                "seed_range_overflow", f"{prefix}/spec/budget")
        quotas = dict(zip(V1_KEYS, spec["quotas"]["counts"]))
        require(sum(quotas.values()) == spec["poolSize"], "invalid_quota_total", f"{prefix}/spec/quotas")
        previous = [0] + limits[:-1]
        probabilities = {k: Q(b) - Q(a) for k, a, b in zip(V1_KEYS, previous, limits)}
        require(all(probabilities[k] for k, n in quotas.items() if n), "invalid_run_spec", f"{prefix}/spec/quotas")
        estimated_draws = str(ceil(max(n / probabilities[k] for k, n in quotas.items() if n)))
        method = "exact"
        draws = []
        for seed in range(spec["seed"], spec["seed"] + spec["budget"]):
            fraction = Q(mix32(seed), 1 << 32)
            draws.append(next(key for key, threshold in zip(V1_KEYS, limits) if fraction < threshold))
        _, fills, order = retention(draws, quotas, spec["seed"])
        last_fill = max(fills.values()) if len(fills) == sum(n > 0 for n in quotas.values()) else None
    ids = apply_swaps(order, draws, spec["seed"], side["swaps"], prefix)
    return dict(candidates=Counter(draws), retained=Counter(draws[i - spec["seed"]] for i in ids),
                quotas=quotas, ids=set(ids), estimated_draws=estimated_draws, method=method,
                last_fill=last_fill)


def compare(request):
    active, baseline = request["active"], request["baseline"]
    require(active["gameId"] == baseline["gameId"], "different_games", "/active/gameId")
    a, b = compare_side(active, "/active"), compare_side(baseline, "/baseline")
    keys = sorted(a["quotas"].keys() | b["quotas"].keys() | a["candidates"].keys() | b["candidates"].keys())

    def aligned(side):
        return dict(quotas=[side["quotas"].get(k) for k in keys],
                    candidates=metrics(side["candidates"], keys), retained=metrics(side["retained"], keys),
                    deficits=[max(0, side["quotas"].get(k, 0) - side["retained"][k]) for k in keys],
                    estimatedDraws=side["estimated_draws"], lastFillAt=side["last_fill"],
                    method=side["method"])
    aa, bb = aligned(a), aligned(b)
    delta = lambda x, y: rat(Q(x) - Q(y)) if x is not None and y is not None else None
    shared = len(a["ids"] & b["ids"])
    return dict(keys=list(map(rat, keys)), active=aa, baseline=bb, sharedSeeds=shared,
                sharedPercent=rat(Q(100 * shared, len(a["ids"]))) if a["ids"] else None,
                candidateRtpDelta=delta(aa["candidates"]["rtpPercent"], bb["candidates"]["rtpPercent"]),
                retainedRtpDelta=delta(aa["retained"]["rtpPercent"], bb["retained"]["rtpPercent"]))


ROUTES = {
    "forecast": ("ForecastRequest", "Forecast"), "plan": ("RunSpec", "Plan"),
    "runs": ("RunSpec", "Run"), "detail": ("DetailRequest", "Detail"),
    "swaps": ("SwapRequest", "SwapResult"), "search": ("RunSpec", "Search"),
    "compare": ("CompareRequest", "Compare"), "export": ("ExportRequest", "Bundle"),
    "replay": ("Bundle", "ReplayResult"),
}
STATUS = {
    "malformed_json": 400, "unauthenticated": 401, "forbidden_origin": 403,
    "unsupported_api_version": 404, "request_too_large": 413, "unsupported_media_type": 415,
    "retry_exhausted": 500, "response_too_large": 500, "internal_error": 500, "service_busy": 503,
}


@lru_cache(maxsize=1)
def schema_registry():
    v2 = json.loads((HERE / "schema.json").read_text(encoding="utf-8"))
    v1 = json.loads((HERE.parents[1] / "solar-ridge/service/schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(v2)
    registry = Registry().with_resources((schema["$id"], Resource.from_contents(schema))
                                         for schema in (v1, v2))
    return registry, v2["$id"]


def shape(name, payload):
    registry, identifier = schema_registry()
    # Use the extended validator for v2 integer fields. Binary64 v1 fields keep
    # their original numeric schema.
    WireValidator({"$ref": f"{identifier}#/$defs/{name}"}, registry=registry).validate(payload)


def pointer(parts):
    return "".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in parts)


def check_versions(operation, body):
    if not isinstance(body, dict):
        return
    if operation == "replay":
        require(body.get("bundleVersion") == 2, "unsupported_bundle_version", "/bundleVersion")
    if operation == "compare":
        for side in ("active", "baseline"):
            member = body.get(side)
            if isinstance(member, dict):
                require(member.get("apiVersion") in (1, 2), "unsupported_api_version", f"/{side}/apiVersion")
                if member["apiVersion"] == 2 and isinstance(member.get("spec"), dict):
                    require(member["spec"].get("versions") == VERSIONS, "unsupported_api_version",
                            f"/{side}/spec/versions")
        return
    wrapped = operation in ("detail", "swaps", "export", "replay")
    spec = body.get("spec") if wrapped else body
    if isinstance(spec, dict):
        prefix = "/spec" if wrapped else ""
        code = "unsupported_bundle_version" if operation == "replay" else "unsupported_api_version"
        require(spec.get("versions") == VERSIONS, code, prefix + "/versions")
        if operation != "forecast":
            require(spec.get("poolSize") != 0, "empty_pool", prefix + "/poolSize")


def dispatch(request):
    version, operation = request["path"].split("/")[-2:]
    require(version == "v2", "unsupported_api_version", None)
    require(request.get("contentType", "application/json") == "application/json",
            "unsupported_media_type", None)
    raw = (request["rawBody"] if "rawBody" in request else compact(request["body"])).encode("utf-8")
    body = parse(raw, BUNDLE_LIMIT if operation == "replay" else REQUEST_LIMIT)
    check_versions(operation, body)
    try:
        shape(ROUTES[operation][0], body)
    except ValidationError as exc:
        raise ContractError("invalid_run_spec", pointer(exc.absolute_path)) from exc
    if operation == "forecast":
        result = forecast_for(body["model"])
    elif operation == "plan":
        result = plan(body)
    elif operation == "runs":
        result = run(body)
    elif operation == "detail":
        result = detail(body["spec"], body["seed"])
    elif operation == "search":
        result = search(body)
    elif operation == "compare":
        result = compare(body)
    else:
        original = nested("/spec", run, body["spec"])
        if operation == "swaps":
            result = swapped(body, original)
        elif operation == "export":
            result = bundle(body, original)
        else:
            fields = {k: body[k] for k in ("gameId", "title", "spec", "swaps")}
            replayed = bundle(fields, original)
            for key in ("plan", "fingerprint", "kind", "checks", "shuffledSeeds"):
                require(body[key] == replayed[key], "bundle_mismatch", "/" + key)
            result = dict(**fields, fingerprint=replayed["fingerprint"], run=original)
    limit = BUNDLE_LIMIT if operation == "export" else RESPONSE_LIMIT
    body_fits(result, limit)
    shape(ROUTES[operation][1], result)
    return result


def validated_exchange(exchange):
    request = exchange["request"]
    response = exchange["response"]
    expected = response["body"]
    try:
        actual = dispatch(request)
    except ContractError as exc:
        status = 422 if exc.path is not None and exc.code == "unsupported_api_version" else STATUS.get(exc.code, 422)
        assert response["status"] == status, (exchange["name"], exc, status)
        shape("ErrorResponse", expected)
        machine = dict(expected["error"])
        del machine["message"]
        assert machine == dict(code=exc.code, path=exc.path, **exc.fields), (exchange["name"], machine, exc)
        return
    assert response["status"] == 200, exchange["name"]
    shape(ROUTES[request["path"].split("/")[-1]][1], expected)
    assert compact(actual) == compact(expected), exchange["name"]
    assert parse(compact(expected).encode("utf-8"), BUNDLE_LIMIT) == expected


def check_vectors(vectors):
    for vector in vectors["digests"]:
        seed = int(vector["seed"])
        assert vector["seed"] == str(seed) and 0 <= seed < 1 << 64
        assert digest(vector["domain"], seed, vector["block"], vector["attempt"]).hex() == vector["sha256"]
    for vector in vectors["tickets"]:
        words = [int(w) for w in vector["words"]]
        try:
            ticket, attempt = tickets(words, vector["weight"])
        except ContractError as exc:
            assert vector["error"] == exc.code
        else:
            assert [ticket, attempt] == [vector["ticket"], vector["attempt"]]
    for vector in vectors["grids"]:
        evaluator = Evaluator(vector["model"])
        actual = evaluator.grid(vector["seed"], vector["domain"])
        assert [evaluator.syms[i]["id"] for i in actual] == vector["cells"]
        assert rat(evaluator.key(evaluator.raw(actual))) == vector["key"]
    assert sorted(s["spec"]["model"]["rules"]["mode"] for s in vectors["starters"]) == ["any", "lines"]
    for starter in vectors["starters"]:
        spec = starter["spec"]
        assert spec["seed"] == 48291 and spec["budget"] == 500_000 and spec["poolSize"] == 100_000
        assert (spec["rtpMicros"], spec["hitMicros"], spec["volatility"], spec["quotas"]) == (
            96_000_000, 30_000_000, "low", {"mode": "fitted"})
        model = spec["model"]
        syms = symbols(model)
        assert (model["columns"], model["rows"]) == (5, 3)
        assert [(s["id"], s["weight"]) for s in syms] == [(chr(97 + i), 10) for i in range(6)]
        is_lines = model["rules"]["mode"] == "lines"
        awards = [(3, 2000), (4, 4000), (5, 8000)] if is_lines else [(5, 200), (6, 400), (7, 800)]
        for symbol in syms:
            assert [(t["count"], t["award"]) for t in symbol["tiers"]] == awards
        if is_lines:
            assert model["rules"]["direction"] == "both"
            assert model["rules"]["paths"] == [[int(row) - 1 for row in path] for path in CLASSIC.split()]
        expected = starter["plan"]
        shape("RunSpec", spec)
        shape("Plan", expected)
        actual = plan(spec)
        assert compact(actual) == compact(expected), starter["name"]
        evidence = masses(actual["forecast"])
        positive = [e for e in actual["quotas"] if e["count"]]
        assert positive == starter["witness"]
        assert sum(e["count"] for e in positive if Q(e["key"])) == 30_000
        assert sum(Q(e["key"]) * e["count"] for e in positive) == 96_000
        assert all(evidence[Q(e["key"])] > 0 for e in positive)
        assert actual["projected"]["hitPercent"] == "30/1"
        assert actual["projected"]["rtpPercent"] == "96/1"
        assert actual["fitResidual"] == "0/1"


def check_safe_numbers(value):
    if type(value) is int:
        assert abs(value) < 1 << 53, f"unsafe JSON integer: {value}"
    elif isinstance(value, list):
        for item in value:
            check_safe_numbers(item)
    elif isinstance(value, dict):
        for item in value.values():
            check_safe_numbers(item)


def main():
    from importlib.metadata import version
    assert version("jsonschema") == "4.26.0", "Install the pinned requirements.txt dependencies"
    files = {name: parse((HERE / f"{name}.json").read_bytes(), BUNDLE_LIMIT)
             for name in ("examples", "vectors")}
    check_safe_numbers(files)
    exchanges = files["examples"]
    assert len({e["name"] for e in exchanges}) == len(exchanges)
    for exchange in exchanges:
        validated_exchange(exchange)
    check_vectors(files["vectors"])
    print(f"Validated {len(exchanges)} v2 exchanges and all stream, grid and starter vectors.")


if __name__ == "__main__":
    main()
