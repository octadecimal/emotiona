"""Reference implementation of v3 planning, retained runs and arrangement search."""

from collections import Counter, defaultdict
from fractions import Fraction as Q
from hashlib import sha256
from math import ceil

from contract_support import REQUEST_LIMIT, legacy
from reel_oracle import (
    BASE_SEED, MAX_CANDIDATES, TRIAL_SIZE,
    ContractError, Reels, draw, forecast, require, shared_stops, stops, validate_model,
)

rat, nested = legacy.rat, legacy.nested
pack_values = legacy.pack_values
masses, metrics, keyed, checks = legacy.masses, legacy.metrics, legacy.keyed, legacy.checks


def supported(odds, mass):
    if odds["method"] == "exact":
        return "exact" if mass else "impossible"
    if not mass:
        return "unseen"
    return "sparse" if mass < 30 else "observed"


def supply(odds, quotas):
    evidence = masses(odds)
    positive = {key: count for key, count in quotas.items() if count}
    ratios = []
    for key, count in sorted(positive.items()):
        mass = evidence.get(key, 0)
        require(mass > 0, "unsupplied_quota", "/quotas", key=rat(key), support=supported(odds, mass))
        ratios.append((Q(count * int(odds["denominator"]), mass), -key))
    ratio, negative_key = max(ratios)
    require(ceil(ratio).bit_length() <= 2048, "estimate_overflow", "/quotas")
    return ratio, -negative_key


def check_spec(spec, search=False, extra_forecasts=0, extra_work=0):
    require(spec["seed"] + max(spec["budget"] - 1, 0) <= legacy.MASK32,
            "seed_range_overflow", "/budget")
    model = spec["model"]
    bound = validate_model(model)
    basis = spec.get("fitBasis")
    changed = basis is not None and basis["strips"] != model["strips"]
    Reels(model).admission(bound, spec["budget"], spec["poolSize"], search,
                           extra_forecasts + int(changed), extra_work)


def original_fit(spec, current_odds):
    basis = spec.get("fitBasis")
    if basis is None:
        return current_odds, None
    model = spec["model"]
    strips = basis["strips"]
    require(list(map(Counter, strips)) == list(map(Counter, model["strips"])),
            "invalid_fit_basis", "/fitBasis/strips")
    require(spec["quotas"] == {"mode": "explicit", "counts": basis["quotas"]},
            "invalid_fit_basis", "/fitBasis/quotas")
    original_model = dict(model, strips=strips)
    try:
        counts = legacy.read_counts(basis["quotas"])
        require(sum(counts.values()) == spec["poolSize"], "invalid_fit_basis", "/fitBasis/quotas")
        odds = forecast(original_model)
        require(counts.keys() == masses(odds).keys(), "invalid_fit_basis", "/fitBasis/quotas")
        supply(odds, counts)
    except ContractError as exc:
        raise ContractError("invalid_fit_basis", "/fitBasis/quotas") from exc
    return odds, counts


def plan(spec):
    check_spec(spec)
    odds = forecast(spec["model"])
    fit_odds, basis_counts = original_fit(spec, odds)
    explicit = None
    if spec["quotas"]["mode"] == "explicit":
        explicit = legacy.read_counts(spec["quotas"]["counts"])
        require(sum(explicit.values()) == spec["poolSize"], "invalid_quota_total", "/quotas/counts")
        supply(fit_odds, explicit)
        require(explicit.keys() == masses(fit_odds).keys(), "invalid_quotas", "/quotas/counts")
    fitted, coincident, exhausted = legacy.fit(spec, fit_odds)
    if basis_counts is not None and spec["fitBasis"]["quotaMode"] == "fitted":
        require(basis_counts == fitted, "invalid_fit_basis", "/fitBasis/quotas")
    allocation = fitted if explicit is None else explicit
    ratio, limiting = supply(odds, allocation)
    quotas = {key: allocation.get(key, 0) for key in masses(odds)}
    projected = metrics(quotas, sorted(quotas))
    fit_metrics = metrics(fitted, sorted(fitted))
    target_variance = fit_metrics["variance"]
    goal = Q(spec["poolSize"] * spec["rtpMicros"], 100_000_000)
    return dict(forecast=odds, quotas=keyed(quotas), targetVariance=target_variance,
                keepPercent=rat(Q(100 * spec["poolSize"], spec["budget"])) if spec["budget"] else None,
                estimatedDraws=str(ceil(ratio)), limitingKey=rat(limiting), projected=projected,
                fitResidual=rat(Q(fit_metrics["payout"]) - goal),
                projectedResidual=rat(Q(projected["payout"]) - goal), coincident=coincident,
                fitExhausted=exhausted, projectedChecks=checks(quotas, quotas, spec, target_variance))


def shuffle(ids, seed):
    ids = list(ids)
    for j in range(len(ids) - 1, 0, -1):
        i = draw(4, seed, j, j + 1)
        ids[i], ids[j] = ids[j], ids[i]
    return ids


def retain(draws, quotas, seed):
    by_key = defaultdict(list)
    fills = {}
    for index, key in enumerate(draws, start=1):
        quota = quotas.get(key, 0)
        if quota and len(by_key[key]) < quota:
            by_key[key].append(seed + index - 1)
            if len(by_key[key]) == quota:
                fills[key] = index
    ids = [candidate for key in sorted(by_key) for candidate in by_key[key]]
    return Counter({key: len(values) for key, values in by_key.items()}), fills, shuffle(ids, seed)


def run(spec):
    planned = plan(spec)
    reels = Reels(spec["model"])
    seed = spec["seed"]
    draws = [reels.key(reels.raw(reels.grid(stops(reels.lengths, 0, i))))
             for i in range(seed, seed + spec["budget"])]
    candidates = Counter(draws)
    quotas = legacy.read_counts(planned["quotas"])
    keys = sorted(candidates.keys() | quotas.keys())
    assert len(keys) <= 1024
    indices = {key: i for i, key in enumerate(keys)}
    retained, fills, ids = retain(draws, quotas, seed)
    complete = len(fills) == sum(n > 0 for n in quotas.values())
    return dict(plan=planned, keys=list(map(rat, keys)),
                drawKeys=pack_values("H", (indices[key] for key in draws)),
                shuffledSeeds=pack_values("I", ids), keyFillAt=[fills.get(key) for key in keys],
                lastFillAt=max(fills.values()) if complete else None,
                candidates=metrics(candidates, keys), retained=metrics(retained, keys),
                checks=checks(retained, quotas, spec, planned["targetVariance"]))


def math_model(model):
    return dict(model, symbols=[{key: symbol[key] for key in ("id", "tiers")}
                                for symbol in model["symbols"]])


def forecast_input(versions, model):
    return legacy.compact(dict(versions=versions, model=math_model(model))).encode("utf-8")


def forecast_fingerprint(versions, model):
    return sha256(b"emotiona-reel-forecast-v3\0" + forecast_input(versions, model)).hexdigest()


def canonical_input(spec, quotas, swaps):
    math_spec = dict(spec, model=math_model(spec["model"]))
    return legacy.compact(dict(spec=math_spec, quotas=quotas, swaps=swaps)).encode("utf-8")


def fingerprint(spec, quotas, swaps):
    return sha256(b"emotiona-reel-v3\0" + canonical_input(spec, quotas, swaps)).hexdigest()


def check_scope(request, quotas, prefix=""):
    if "runFingerprint" in request:
        require(request["runFingerprint"] == fingerprint(request["spec"], quotas, []),
                "stale_run", prefix + "/runFingerprint")


def detail(request):
    spec, seed = request["spec"], request["seed"]
    planned = nested("/spec", plan, spec)
    check_scope(request, planned["quotas"])
    require(spec["seed"] <= seed < spec["seed"] + spec["budget"], "seed_out_of_range", "/seed")
    reels = Reels(spec["model"])
    positions = stops(reels.lengths, 0, seed)
    cells = reels.grid(positions)
    return dict(seed=seed, stops=list(positions), cells=[reels.syms[i]["id"] for i in cells],
                awards=reels.explanation(cells), stakes=reels.stakes, key=rat(reels.key(reels.raw(cells))))


def swapped(request, original, prefix=""):
    spec, edits = request["spec"], request["swaps"]
    quotas = original["plan"]["quotas"]
    check_scope(request, quotas, prefix)
    draws, order = legacy.unpack_run(original)
    edited = legacy.apply_swaps(order, draws, spec["seed"], edits, prefix)
    return dict(shuffledSeeds=pack_values("I", edited), fingerprint=fingerprint(spec, quotas, edits))


def bundle(request, original):
    legacy.title_check(request["title"])
    fields = {key: request[key] for key in ("gameId", "title", "spec", "swaps")}
    return dict(**fields, **swapped(request, original), bundleVersion=3,
                checks=original["checks"], plan=original["plan"],
                kind="pool" if all(original["checks"].values()) else "diagnostic")


def replay(request, original):
    fields = {key: request[key] for key in ("gameId", "title", "spec", "swaps")}
    expected = bundle(fields, original)
    for key in ("plan", "fingerprint", "kind", "checks", "shuffledSeeds"):
        require(request[key] == expected[key], "bundle_mismatch", "/" + key)
    return dict(**fields, fingerprint=expected["fingerprint"], run=original)


def proposals(model):
    strips = model["strips"]
    result = set()
    for seed in range(BASE_SEED, BASE_SEED + MAX_CANDIDATES * 8):
        reel = draw(3, seed, 0, len(strips))
        strip = strips[reel]
        a, b = sorted(draw(3, seed, lane, len(strip)) for lane in (1, 2))
        if strip[a] != strip[b]:
            result.add((reel, a, b))
            if len(result) == MAX_CANDIDATES - 1:
                break
    return [None, *(dict(reel=reel, **{"from": a, "to": b}) for reel, a, b in sorted(result))]


def rearrange(model, swap):
    if swap is None:
        return model
    strips = list(model["strips"])
    reel = swap["reel"]
    strip = strips[reel] = list(strips[reel])
    a, b = swap["from"], swap["to"]
    strip[a], strip[b] = strip[b], strip[a]
    return dict(model, strips=strips)


def trial_odds(model, positions):
    result = Reels(model)
    histogram, _ = result.histogram((result.grid(position), 1) for position in positions)
    return dict(method="estimated", sampleSize=TRIAL_SIZE, denominator=str(TRIAL_SIZE),
                entries=[dict(key=rat(result.key(raw)), mass=str(mass)) for raw, mass in histogram.items()])


def search_evidence(odds, quotas, budget):
    mass_map = masses(odds)
    size = int(odds["denominator"])
    positive = [(key, count) for key, count in sorted(quotas.items()) if count]
    entries = []
    fill = 0
    for key, count in positive:
        mass = mass_map.get(key, 0)
        entries.append(dict(key=rat(key), mass=str(mass), support=supported(odds, mass)))
        fill += min(count, budget * mass // size)
    ratio = limiting = None
    if all(mass_map.get(key, 0) for key, _ in positive):
        ratio, limiting = supply(odds, quotas)
    return dict(method=odds["method"], sampleSize=odds["sampleSize"], denominator=odds["denominator"],
                supply=entries, limitingKey=rat(limiting) if limiting is not None else None,
                limitingRatio=rat(ratio) if ratio is not None else None,
                estimatedDraws=str(ceil(ratio)) if ratio is not None else None, estimatedFill=fill)


def search(request):
    spec = request["spec"]
    require(not request["swaps"], "edited_source", "/swaps")
    require(spec["budget"] >= spec["poolSize"], "budget_below_pool", "/spec/budget")
    nested("/spec", check_spec, spec, True)
    baseline = nested("/spec", plan, spec)
    quotas = legacy.read_counts(baseline["quotas"])
    model = spec["model"]
    vectors = shared_stops(tuple(map(len, model["strips"])), 2, TRIAL_SIZE)
    trials = []
    for index, swap in enumerate(proposals(model)):
        candidate = rearrange(model, swap)
        candidate_reels = Reels(candidate)
        candidate_reels.admission(validate_model(candidate))
        odds = trial_odds(candidate, vectors)
        trials.append(dict(index=index, swap=swap, estimate=search_evidence(odds, quotas, spec["budget"])))

    def ratio(evidence):
        value = evidence["limitingRatio"]
        return Q(value) if value is not None else None

    source_odds = baseline["forecast"]
    source_evidence = search_evidence(source_odds, quotas, spec["budget"])
    source = dict(index=0, forecast=source_odds, estimate=source_evidence)
    trial_source = ratio(trials[0]["estimate"])
    contenders = [(value, trial["index"]) for trial in trials[1:]
                  if (value := ratio(trial["estimate"])) is not None
                  and (trial_source is None or value < trial_source)]
    finalists = []
    selected = dict(index=0, spec=spec)
    if contenders:
        _, index = min(contenders)
        candidate = rearrange(model, trials[index]["swap"])
        odds = forecast(candidate)
        evidence = search_evidence(odds, quotas, spec["budget"])
        finalists.append(dict(index=index, forecast=odds, estimate=evidence))
        contender = ratio(evidence)
        if contender is not None and contender < ratio(source_evidence):
            basis = spec.get("fitBasis", dict(strips=model["strips"], quotaMode=spec["quotas"]["mode"],
                                              quotas=baseline["quotas"]))
            selected_spec = dict(spec, model=candidate, fitBasis=basis,
                                 quotas=dict(mode="explicit", counts=basis["quotas"]))
            require(len(legacy.compact(selected_spec).encode("utf-8")) <= REQUEST_LIMIT,
                    "request_too_large", "/spec")
            nested("/spec", plan, selected_spec)
            selected = dict(index=index, spec=selected_spec)
    return dict(trials=trials, source=source, finalists=finalists, selected=selected)


def compare_side(side, prefix):
    if side["apiVersion"] != 3:
        return dict(legacy.compare_side(side, prefix), forecast=None)
    spec = side["spec"]
    original = nested(prefix + "/spec", run, spec)
    draws, order = legacy.unpack_run(original)
    quotas = original["plan"]["quotas"]
    check_scope(side, quotas, prefix)
    ids = legacy.apply_swaps(order, draws, spec["seed"], side["swaps"], prefix)
    odds = original["plan"]["forecast"]
    return dict(candidates=Counter(draws), retained=Counter(draws[i - spec["seed"]] for i in ids),
                quotas=legacy.read_counts(quotas), ids=set(ids), last_fill=original["lastFillAt"],
                estimated_draws=original["plan"]["estimatedDraws"], method=odds["method"], forecast=odds)


def compare_admission(sides):
    reel_sides = [(prefix, side["spec"]) for prefix, side in sides if side["apiVersion"] == 3]
    if len(reel_sides) < 2:
        # Mixed requests use the unchanged per-version admission on each leg.
        return
    (prefix, source), (other_prefix, other) = reel_sides
    nested(other_prefix + "/spec", check_spec, other)
    other_reels = Reels(other["model"])
    evaluation, _ = other_reels.work_costs()
    other_cost = other["budget"] * (evaluation + 8 * other_reels.x) + other_reels.forecast_reserve()
    if "fitBasis" in other and other["fitBasis"]["strips"] != other["model"]["strips"]:
        other_cost += other_reels.forecast_reserve()
    # Reserve two further ordinary forecasts for this comparison pair, each
    # priced using its own model and in addition to the source ordinary method.
    nested(prefix + "/spec", check_spec, source, False, 1, other_cost)


def compare(request):
    active, baseline = request["active"], request["baseline"]
    require(active["gameId"] == baseline["gameId"], "different_games", "/active/gameId")
    compare_admission((("/active", active), ("/baseline", baseline)))
    a, b = compare_side(active, "/active"), compare_side(baseline, "/baseline")
    keys = sorted(a["quotas"].keys() | b["quotas"].keys() | a["candidates"].keys() | b["candidates"].keys())

    def aligned(side):
        return dict(quotas=[side["quotas"].get(key) for key in keys], forecast=side["forecast"],
                    candidates=metrics(side["candidates"], keys), retained=metrics(side["retained"], keys),
                    deficits=[max(0, side["quotas"].get(key, 0) - side["retained"][key]) for key in keys],
                    estimatedDraws=side["estimated_draws"], lastFillAt=side["last_fill"], method=side["method"])

    def delta(a, b):
        return rat(Q(a) - Q(b)) if a is not None and b is not None else None

    aa, bb = aligned(a), aligned(b)
    shared = len(a["ids"] & b["ids"])
    return dict(keys=list(map(rat, keys)), active=aa, baseline=bb, sharedSeeds=shared,
                sharedPercent=rat(Q(100 * shared, len(a["ids"]))) if a["ids"] else None,
                candidateRtpDelta=delta(aa["candidates"]["rtpPercent"], bb["candidates"]["rtpPercent"]),
                retainedRtpDelta=delta(aa["retained"]["rtpPercent"], bb["retained"]["rtpPercent"]))
